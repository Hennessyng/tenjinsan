import { mkdir, writeFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"
import { anonymousLocal, proxyAnonymousApi, selectAnonymousStudy } from "./anonymous-local.ts"
import { browserConnectionFixture } from "./browser-connection-fixture.ts"
import { managedRpcFixture } from "./managed-rpc-fixture.ts"

async function sendReview(page: Page, fixture: Awaited<ReturnType<typeof managedRpcFixture>>) {
  await proxyAnonymousApi(page, fixture)
  await anonymousLocal(page, fixture, "http://127.0.0.1:4173/sources")
  await selectAnonymousStudy(page)
  await page.goto("http://127.0.0.1:4173/sources/revision-fixture/setup")
  await page.getByRole("button", { name: "Connect ChatGPT", exact: true }).click()
  const models = page.getByRole("combobox", { name: "Provider and model", exact: true })
  await expect(models).toContainText("ChatGPT subscription / Study model")
  await models.selectOption("chatgpt-subscription/study-model")
  await expect(
    page.getByText(
      "This setup includes every extracted resource and block, main chapters and supplementary text alike. There is nothing to select.",
      { exact: true },
    ),
  ).toBeVisible()
  await page.getByRole("button", { name: "Review transmission", exact: true }).click()
  await expect(
    page.getByRole("region", { name: "Tool-managed execution", exact: true }),
  ).toBeVisible()
}

for (const width of [375, 768, 1280]) {
  test(`ChatGPT synthetic managed RPC completes verified fixture analysis at ${width}px`, async ({
    page,
  }, info) => {
    const fixture = await managedRpcFixture()
    const evidence = info.outputPath("TEN-21")
    await mkdir(evidence, { recursive: true })
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    try {
      // Given
      await page.setViewportSize({ width, height: 900 })
      await sendReview(page, fixture)
      await page
        .getByRole("region", { name: "Tool-managed execution", exact: true })
        .scrollIntoViewIfNeeded()
      await page.screenshot({
        path: `${evidence}/codex-${width}-review.png`,
        fullPage: true,
        mask: [page.locator(".subscription-observations dd, code, .metadata, small")],
      })
      // When
      await page.getByRole("button", { name: "Send", exact: true }).click()
      await expect(
        page.getByRole("heading", { name: "Transmission approved", exact: true }),
      ).toBeVisible()
      await fixture.localWorker.settled()
      await page.getByRole("link", { name: "View analysis progress", exact: true }).click()
      await expect(page).toHaveURL(/\/jobs\?setup=/)
      // Then
      await expect(
        page.getByRole("heading", { name: "Analysis · Completed", exact: true }).first(),
      ).toBeVisible()
      await expect(
        page.getByRole("region", { name: "Tool-managed execution", exact: true }).first(),
      ).toBeVisible()
      await page
        .getByRole("heading", { name: "Analysis · Completed", exact: true })
        .first()
        .scrollIntoViewIfNeeded()
      await page.screenshot({
        path: `${evidence}/codex-${width}-completed.png`,
        fullPage: true,
        mask: [page.locator("code, .metadata, small")],
      })
      expect(fixture.localWorker.errors).toEqual([])
      const study = fixture.storage.sources.listStudiesByEdition("edition-fixture")[0]
      if (!study) throw new TypeError("Missing synthetic study")
      const current = fixture.storage.revisions.current({
        studyId: study.id,
        ownerId: study.ownerId,
      })
      expect(current.analysis?.status).toBe("successful")
      expect(current.analysis?.chapters).toHaveLength(2)
      expect(current.analysis?.chapters.every((chapter) => chapter.status === "complete")).toBe(
        true,
      )
      expect(current.analysis?.wholeBook?.phase).toBe("complete")
      expect(current.analysis?.wholeBook?.verification).toHaveLength(
        (current.analysis?.wholeBook?.maps.length ?? 0) + 1,
      )
      const jobs = fixture.storage.execution.listSetupJobs(current.setup.id)
      expect(
        jobs.every(
          (job) =>
            job.provider === "chatgpt-subscription" &&
            job.model === "study-model" &&
            job.state === "completed",
        ),
      ).toBe(true)
      await writeFile(
        info.outputPath("fixture-execution.json"),
        JSON.stringify(
          {
            fixtureOnly: true,
            analysis: current.analysis,
            jobs,
            attempts: jobs.flatMap((job) => fixture.storage.execution.listAttempts(job.runId)),
          },
          null,
          2,
        ),
      )
      expect(errors).toEqual([])
    } finally {
      await fixture.close()
    }
  })

  test(`Grok is retained read-only and never dispatched at ${width}px`, async ({ page }, info) => {
    const fixture = await browserConnectionFixture("local")
    try {
      await proxyAnonymousApi(page, fixture)
      await anonymousLocal(page, fixture, "http://127.0.0.1:4173/sources")
      await selectAnonymousStudy(page)
      await page.setViewportSize({ width, height: 900 })
      await page.goto("http://127.0.0.1:4173/sources/revision-fixture/setup")
      const grok = page.getByRole("region", { name: "Grok", exact: true })
      await expect(grok.getByRole("status")).toHaveText("Historical route — read-only")
      await expect(grok.getByRole("button")).toHaveCount(0)
      const denied = await page.request.post(
        `${fixture.origin}/api/subscription-connections/grok-subscription/connect`,
        { headers: { origin: fixture.origin }, data: {} },
      )
      expect(denied.status()).toBe(409)
      expect(await denied.json()).toEqual({
        error: "route-re-review-required",
        transmission: "not-sent",
      })
      await grok.scrollIntoViewIfNeeded()
      await page.screenshot({
        path: info.outputPath(`grok-${width}-read-only.png`),
        fullPage: true,
      })
      expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
      expect(fixture.calls.legacy).toBe(0)
    } finally {
      await fixture.close()
    }
  })
}

for (const scenario of ["malformed", "fallback"] as const) {
  test(`synthetic managed ${scenario} cannot expose successful analysis or another route`, async ({
    page,
  }) => {
    const fixture = await managedRpcFixture(scenario)
    try {
      await sendReview(page, fixture)
      const sent = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname.startsWith("/api/study-setup/"),
      )
      await page.getByRole("button", { name: "Send", exact: true }).click()
      expect((await sent).status()).toBe(200)
      await fixture.localWorker.settled()
      const setup = fixture.storage.sources.getLatestSetup("study-fixture")
      if (!setup) throw new TypeError("Missing reviewed fake RPC setup")
      const jobs = fixture.storage.execution.listSetupJobs(setup.id)
      const attempts = jobs.flatMap((job) => fixture.storage.execution.listAttempts(job.runId))
      await writeFile(
        test.info().outputPath("fixture-execution.json"),
        JSON.stringify(
          {
            fixtureOnly: true,
            scenario,
            jobs,
            attempts,
            workerErrors: fixture.localWorker.errors,
          },
          null,
          2,
        ),
      )
      expect(fixture.storage.counts().attempts).toBeGreaterThan(0)
      expect(
        jobs.every((job) => job.provider === "chatgpt-subscription" && job.model === "study-model"),
      ).toBe(true)
      expect(jobs.some((job) => job.state === "failed" || job.state === "paused")).toBe(true)
      switch (scenario) {
        case "malformed":
          expect(jobs).toContainEqual(
            expect.objectContaining({
              state: "failed",
              error: expect.objectContaining({ code: "malformed-output" }),
            }),
          )
          expect(attempts.map((attempt) => attempt.state)).toEqual([
            "response-received",
            "response-received",
          ])
          break
        case "fallback":
          expect(jobs).toContainEqual(expect.objectContaining({ state: "paused", reason: "owner" }))
          expect(attempts.map((attempt) => attempt.state)).toEqual(["dispatching"])
          break
        default: {
          const unexpected: never = scenario
          throw new TypeError(`Unexpected fixture scenario: ${unexpected}`)
        }
      }
      expect(fixture.storage.interviews.latest("study-fixture")).toBeNull()
      const study = fixture.storage.sources.listStudiesByEdition("edition-fixture")[0]
      if (!study) throw new TypeError("Missing synthetic study")
      expect(
        fixture.storage.revisions.current({ studyId: study.id, ownerId: study.ownerId }).analysis,
      ).toBeNull()
      expect(fixture.storage.counts().publications).toBe(0)
    } finally {
      await fixture.close()
    }
  })
}
