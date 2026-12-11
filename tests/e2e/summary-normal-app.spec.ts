import { mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { expect, test } from "@playwright/test"
import { z } from "zod"
import {
  expectProcessSourceCoverage,
  importProcessBook,
  reviewProcessSummary,
  SavedProcessSummary,
  sendProcessSummary,
} from "./summary-process-actions.ts"
import { processSummary } from "./summary-process-documents.ts"
import { summaryProcessFixture } from "./summary-process-fixture.ts"

test("normal app imports EPUB and TXT, sends each once, then reopens SQLite summaries after real disconnected process restart", async ({
  page,
}) => {
  // Given: real production application/worker children; only the managed-provider boundary is fake.
  const artifacts = resolve(".sisyphus/runs/TEN-30/normal-app")
  await mkdir(artifacts, { recursive: true })
  const fixture = await summaryProcessFixture(artifacts)
  const errors: string[] = []
  const consoleErrors: string[] = []
  const browserPosts: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text())
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    expect(url.origin).toBe(fixture.origin)
    if (request.method() === "POST") browserPosts.push(url.pathname)
  })
  page.on("dialog", async (dialog) => {
    expect(["confirm", "beforeunload"]).toContain(dialog.type())
    await dialog.accept()
  })
  const accepted: {
    readonly format: "epub" | "txt"
    readonly view: z.infer<typeof SavedProcessSummary>
  }[] = []
  try {
    for (const format of ["epub", "txt"] as const) {
      const prior = fixture.counts()
      const input = await importProcessBook(page, fixture, { format })
      expect(input.response.status()).toBe(202)
      const revision = z
        .object({ normalizationRevisionId: z.string() })
        .parse(input.body).normalizationRevisionId
      expect(fixture.counts()).toMatchObject({
        jobs: prior.jobs,
        attempts: prior.attempts,
        grants: prior.grants,
      })
      expect(await fixture.requests()).toHaveLength(accepted.length)
      const reviewed = await reviewProcessSummary(page, revision)
      expect(reviewed.response.status()).toBe(201)
      const setup = z
        .object({
          setupId: z.string(),
          normalization: z.object({ id: z.string(), coverage: z.enum(["complete", "partial"]) }),
        })
        .parse(reviewed.body)
      expect(fixture.counts()).toMatchObject({
        jobs: prior.jobs,
        attempts: prior.attempts,
        grants: prior.grants,
      })
      if (format === "epub") {
        expect(setup.normalization.coverage).toBe("partial")
        await expect(page.getByText("removed:script", { exact: true })).toBeVisible()
        await expect(page.getByText("outside-spine", { exact: true })).toBeVisible()
      }
      await page.screenshot({ path: join(artifacts, `${format}-review.png`) })
      const view = await sendProcessSummary(page, fixture, setup)
      const expected = processSummary(format === "epub" ? "EPUB" : "TXT")
      expect(view.output).toEqual(expected)
      expect(view).toMatchObject({ attempts: 1, usageReported: true })
      await expect(page.getByText(expected.summary, { exact: true })).toBeVisible()
      await expect(page.getByText(expected.keyIdeas[0] ?? "", { exact: true })).toBeVisible()
      await expect(page.getByText(expected.qualifications[0] ?? "", { exact: true })).toBeVisible()
      await expect(page.getByText(expected.coverage, { exact: true })).toBeVisible()
      accepted.push({ format, view })
      expect(await fixture.requests()).toHaveLength(accepted.length)
      expect(consoleErrors).toEqual([])
      await page.locator("#summary-status").scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(artifacts, `${format}-saved-status.png`) })
    }
    // When: unsupported envelopes and empty input are refused before any book transmission.
    const beforeRefusal = fixture.counts()
    // One 12,000-character legacy window exceeds the byte limit in UTF-8, even before framing.
    const large = await importProcessBook(page, fixture, {
      format: "txt",
      body: Buffer.from("あ".repeat(12_000)),
    })
    expect(large.response.status()).toBe(202)
    const largeRevision = z
      .object({ normalizationRevisionId: z.string() })
      .parse(large.body).normalizationRevisionId
    const refusal = await reviewProcessSummary(page, largeRevision)
    expect(refusal.response.status()).toBe(422)
    expect(refusal.body).toMatchObject({ error: "summary-request-limit", transmission: "not-sent" })
    await expect(page.getByRole("alert")).toContainText("exceeds this policy’s byte limit")
    const empty = await importProcessBook(page, fixture, {
      format: "txt",
      body: Buffer.from(" \n "),
    })
    expect(empty.response.status()).toBe(422)
    expect(empty.body).toMatchObject({ error: "empty-text" })
    await expect(page.getByRole("alert")).toContainText(/text/i)
    expect(fixture.counts()).toMatchObject({
      jobs: beforeRefusal.jobs,
      attempts: beforeRefusal.attempts,
      grants: beforeRefusal.grants,
    })
    const legacyDraft = await page.request.post(
      `${fixture.origin}/api/study-setup/${largeRevision}`,
      {
        headers: { origin: fixture.origin },
        data: { provider: "chatgpt-subscription", model: "study-model" },
      },
    )
    expect(legacyDraft.status()).toBe(201)
    const { setupId } = z.object({ setupId: z.string() }).parse(await legacyDraft.json())
    const setupUrl = `${fixture.origin}/api/study-setup/${largeRevision}/${setupId}`
    expect(await (await page.request.get(setupUrl)).json()).toMatchObject({
      setup: {
        analysis: { analysisPromptVersion: "analysis-1", analysisSchemaVersion: "analysis-1" },
      },
    })
    const beforeLegacySend = fixture.counts()
    const legacy = await page.request.post(setupUrl, {
      headers: { origin: fixture.origin },
      data: { decision: "send" },
    })
    expect(legacy.status()).toBe(422)
    expect(await legacy.json()).toMatchObject({
      coverage: { reason: "request-byte-limit", transmission: "not-sent" },
    })
    expect(fixture.counts()).toEqual(beforeLegacySend)
    const wire = await fixture.requests()
    expect(wire).toHaveLength(2)
    expectProcessSourceCoverage(
      wire,
      accepted.map((item) => item.view),
    )
    expect(wire[0]?.input.map((item) => item.text).join("")).toContain("EPUB garden log")
    expect(wire[1]?.input.map((item) => item.text).join("")).toContain("TXT garden log")
    expect(JSON.stringify(wire)).not.toMatch(/OMITTED_SCRIPT_SENTINEL|OMITTED_APPENDIX_SENTINEL/)
    await expect(page.getByRole("heading", { name: "Your sources", exact: true })).toBeVisible()
    const beforeRestart = fixture.counts()
    const activityBeforeRestart = await fixture.activity()
    await fixture.restartDisconnected()
    expect(fixture.generations).toHaveLength(2)
    expect(fixture.generations[1]?.api).not.toBe(fixture.generations[0]?.api)
    expect(fixture.generations[1]?.worker).not.toBe(fixture.generations[0]?.worker)
    const postsAtReopen = browserPosts.length
    const consoleAtReopen = consoleErrors.length
    // Then: the real restarted application serves the same summaries without connection access or regeneration.
    for (const item of accepted) {
      await page.goto(`${fixture.origin}/sources?lang=en`)
      await page.locator(`a[href="/sources/${item.view.normalization.id}/summary"]`).click()
      await page.getByRole("link", { name: "Read saved summary", exact: true }).click()
      await expect(
        page.getByText(processSummary(item.format === "epub" ? "EPUB" : "TXT").summary, {
          exact: true,
        }),
      ).toBeVisible()
      const postsAtSavedRead = browserPosts.length
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        for (const locale of ["en", "ja"] as const) {
          const path = `/sources/${item.view.normalization.id}/summary/${item.view.setupId}`
          await page.goto(`${fixture.origin}${path}?lang=${locale}`)
          await expect(
            page.getByText(processSummary(item.format === "epub" ? "EPUB" : "TXT").summary, {
              exact: true,
            }),
          ).toBeVisible()
          await page
            .getByRole("link", {
              name: locale === "en" ? "Read summary" : "要約を読む",
              exact: true,
            })
            .click()
          await expect(page.locator("#summary-content")).toBeFocused()
          await page.screenshot({
            path: join(artifacts, `${item.format}-reopen-${locale}-${width}.png`),
          })
          const restored = SavedProcessSummary.parse(
            await (
              await page.request.get(
                `${fixture.origin}/api/summaries/${item.view.normalization.id}/${item.view.setupId}`,
              )
            ).json(),
          )
          expect(restored).toEqual(item.view)
          expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
            false,
          )
        }
      }
      expect(browserPosts.length).toBe(postsAtSavedRead)
    }
    expect(
      browserPosts.slice(postsAtReopen).every((path) => path === "/api/library-selection"),
    ).toBe(true)
    expect(await fixture.activity()).toEqual(activityBeforeRestart)
    expect(await fixture.requests()).toHaveLength(2)
    expect(fixture.counts()).toEqual(beforeRestart)
    expect(errors).toEqual([])
    expect(consoleErrors.slice(consoleAtReopen)).toEqual([])
    expect(
      consoleErrors.every((message) => /server responded with a status of 422/.test(message)),
    ).toBe(true)
    expect(
      (await fixture.activity()).filter((event) => event.method.startsWith("forbidden")),
    ).toEqual([])
    expect(
      (await fixture.activity()).filter((event) => event.method === "dispatch-session"),
    ).toHaveLength(2)
    await writeFile(
      join(artifacts, "results.json"),
      JSON.stringify(
        {
          mode: "normal-production-app-and-worker",
          responseInterception: false,
          generations: fixture.generations,
          accepted,
          fakeDispatches: 2,
          reopenConnectionActivity: 0,
          reopenSummaryMutations: 0,
          reopenLibrarySelections: browserPosts.length - postsAtReopen,
          browserErrors: errors,
          expectedRefusalConsole: consoleErrors,
          finalCounts: beforeRestart,
          widths: [375, 768, 1280],
          locales: ["en", "ja"],
        },
        null,
        2,
      ),
    )
  } finally {
    await fixture.close()
  }
})
