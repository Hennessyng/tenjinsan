import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "@playwright/test"
import { analysisCacheKey, InputCoverage } from "@reading-studio/contracts"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { z } from "zod"
import { anonymousLocal, proxyAnonymousApi } from "./anonymous-local.ts"
import { managedHandoffFixture } from "./managed-handoff-fixture.ts"

for (const width of [375, 768, 1280]) {
  test(`partial EPUB Send recovers a lost response and opens persisted questions at ${width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000)
    const harness = await managedHandoffFixture()
    const evidence = info.outputPath("TEN-25-handoff")
    await mkdir(evidence, { recursive: true })
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.name))
    try {
      // Given
      await proxyAnonymousApi(page, harness)
      await anonymousLocal(page, harness, "http://127.0.0.1:4173/imports?lang=en")
      await page.setViewportSize({ width, height: 900 })
      const bytes = zipFixture(
        epubEntries.map((entry) =>
          entry.name.endsWith("chapter.xhtml")
            ? {
                ...entry,
                text: entry.text.replace(
                  "</body>",
                  "<script>WITHHELD_FIXTURE_PASSAGE</script></body>",
                ),
              }
            : entry,
        ),
      )
      await page
        .getByLabel(/Choose EPUB/)
        .setInputFiles({ name: "synthetic.epub", mimeType: "application/epub+zip", buffer: bytes })
      await page.getByRole("button", { name: "Import document", exact: true }).click()
      await page.getByRole("link", { name: "Read this book", exact: true }).click()
      await page.getByRole("link", { name: "Set up a study", exact: true }).click()
      await page.getByRole("button", { name: "Connect ChatGPT", exact: true }).click()
      const providers = page.getByRole("combobox", { name: "Provider and model", exact: true })
      await expect(providers).toContainText("ChatGPT subscription / Study model")
      await providers.selectOption("chatgpt-subscription/study-model")
      await page.getByRole("button", { name: "Review transmission", exact: true }).click()
      await expect(
        page.getByRole("heading", { name: "Review transmission", exact: true }),
      ).toBeVisible()
      await expect(page.getByText(/Original-file attachment unavailable/)).toBeVisible()
      const setupId = new URL(page.url()).pathname.split("/").at(-1)
      const setup = harness.sourceStorage.sources.getSetup(setupId)
      if (!setup) throw new TypeError("Synthetic setup missing")
      expect(
        harness.sourceStorage.sources.getNormalization(setup.analysis.normalizationRevisionId)
          ?.coverage,
      ).toBe("partial")
      const reviewUrl = page.url()
      await page.screenshot({ path: `${evidence}/review-${width}.png`, fullPage: true })
      let release: () => void = () => {
        throw new TypeError("Pending request missing")
      }
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      let sends = 0
      await page.route("**/api/study-setup/**", async (route) => {
        if (route.request().method() !== "POST") return route.fallback()
        sends++
        await held
        const url = new URL(route.request().url())
        await route.fetch({
          url: `${harness.origin}${url.pathname}${url.search}`,
          headers: { ...route.request().headers(), origin: harness.origin },
        })
        return route.abort("failed")
      })
      // When
      await page.getByRole("button", { name: "Send", exact: true }).click()
      await expect(
        page.getByRole("status").filter({ hasText: "Saving your consent" }),
      ).toBeVisible()
      await expect(
        page.getByRole("button", { name: "Saving consent…", exact: true }),
      ).toBeDisabled()
      await page.screenshot({ path: `${evidence}/pending-${width}.png`, fullPage: true })
      release()
      await expect(
        page.getByRole("heading", { name: "Transmission approved", exact: true }),
      ).toBeVisible()
      await page.screenshot({ path: `${evidence}/accepted-${width}.png`, fullPage: true })
      const worker = harness.startWorker(setup.id)
      await expect
        .poll(() => harness.sourceStorage.interviews.latest(setup.studyId)?.steps.length, {
          timeout: 20000,
        })
        .toBe(1)
      await worker.stop()
      await writeFile(`${evidence}/worker-${width}.log`, worker.output.join(""))
      const inspections = await readFile(join(harness.control, "prompt-inspections.jsonl"), "utf8")
      const checks = inspections
        .trim()
        .split("\n")
        .map((line) =>
          z
            .object({
              stage: z.enum(["analysis", "questions"]),
              excludedSentinelPresent: z.boolean(),
            })
            .parse(JSON.parse(line)),
        )
      expect(checks.some((check) => check.stage === "analysis")).toBe(true)
      expect(checks.some((check) => check.stage === "questions")).toBe(true)
      expect(checks.every((check) => !check.excludedSentinelPresent)).toBe(true)
      await writeFile(`${evidence}/provider-prompt-inspections-${width}.jsonl`, inspections)
      await page.goto(reviewUrl)
      // Then
      await expect(page.locator('[data-analysis-progress="questions-ready"]')).toBeVisible()
      await page.screenshot({ path: `${evidence}/saved-${width}.png`, fullPage: true })
      await page.getByRole("link", { name: "Open saved questions", exact: true }).click()
      await expect(page.getByRole("radio").first()).toBeVisible()
      await page.getByRole("radio").first().check()
      await page.getByRole("button", { name: "Save choices", exact: true }).click()
      await page.reload()
      await expect(page.getByRole("radio").first()).toBeChecked()
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true)
      await page.screenshot({ path: `${evidence}/questions-reloaded-${width}.png`, fullPage: true })
      await page.getByRole("radio").first().scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${evidence}/questions-options-${width}.png`, fullPage: true })
      const analysis = harness.sourceStorage.workflow.findSuccessfulAnalysis(
        analysisCacheKey(setup.analysis),
      )
      expect(analysis?.status).toBe("successful")
      expect(analysis?.wholeBook?.phase).toBe("complete")
      const jobs = harness.sourceStorage.execution.listSetupJobs(setup.id)
      expect(
        jobs.every((job) => job.state === "completed" && job.provider === "chatgpt-subscription"),
      ).toBe(true)
      expect(jobs.filter((job) => job.stage === "questions")).toHaveLength(1)
      expect(sends).toBe(1)
      expect(errors).toEqual([])
      expect(harness.sourceStorage.counts().grants).toBe(1)
      const ledger = await page.request.get(`${harness.origin}/api/study-jobs`)
      expect(ledger.status()).toBe(200)
      const projection = z
        .object({
          jobs: z.array(
            z.object({ id: z.string(), stage: z.string(), inputCoverage: z.array(InputCoverage) }),
          ),
        })
        .parse(await ledger.json())
      expect(projection.jobs.length).toBeGreaterThan(0)
      const coverage = projection.jobs
        .filter((job) => job.stage === "analysis")
        .flatMap((job) => job.inputCoverage)
      const mapIds = analysis?.wholeBook?.parts.map((part) => part.id) ?? []
      expect(mapIds.length).toBeGreaterThan(0)
      const mapping = projection.jobs.filter((job) => mapIds.includes(job.id))
      expect(mapping.map((job) => job.id).sort()).toEqual([...mapIds].sort())
      const normalization = harness.sourceStorage.sources.getNormalization(
        setup.analysis.normalizationRevisionId,
      )
      if (!normalization) throw new TypeError("Synthetic normalization missing")
      const reviewed = normalization.resources
        .flatMap((resource) =>
          resource.status === "included"
            ? resource.blocks
                .filter((block) => block.text.length > 0)
                .map((block) => JSON.stringify([resource.path, block.id, 0, block.text.length]))
            : [],
        )
        .sort()
      expect(
        mapping
          .flatMap((job) => job.inputCoverage)
          .flatMap((item) =>
            item.ranges.map((range) =>
              JSON.stringify([range.resourcePath, range.blockId, range.start, range.end]),
            ),
          )
          .sort(),
      ).toEqual(reviewed)
      for (const item of coverage)
        for (const range of item.ranges) {
          const resource = normalization.resources.find(
            (resource) => resource.path === range.resourcePath,
          )
          if (resource?.status !== "included") throw new TypeError("Unapproved coverage resource")
          const block = resource.blocks.find((block) => block.id === range.blockId)
          if (!block) throw new TypeError("Unapproved coverage block")
          expect(range.start).toBeGreaterThanOrEqual(0)
          expect(range.end).toBeGreaterThan(range.start)
          expect(range.end).toBeLessThanOrEqual(block.text.length)
        }
      expect(
        coverage.every((item) => item.extraction === "partial" && item.omissions.length > 0),
      ).toBe(true)
      expect(JSON.stringify(projection)).not.toContain("WITHHELD_FIXTURE_PASSAGE")
      expect(JSON.stringify(projection)).not.toContain("Archive safety fixture.")
      await writeFile(
        `${evidence}/handoff-state.json`,
        JSON.stringify(
          {
            fixtureOnly: true,
            sends,
            grant: harness.sourceStorage.sources.getGrant(`grant-${setup.id}`),
            analysis,
            jobs,
            projection,
          },
          null,
          2,
        ),
      )
    } finally {
      await page.context().close()
      await harness.close()
    }
  })
}
