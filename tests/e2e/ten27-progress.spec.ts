import { mkdir, writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { ownerJobsFixture } from "@reading-studio/server/owner-jobs-fixture"

const evidence = process.env["STUDIO_QA_EVIDENCE_DIR"]
for (const width of [375, 768, 1280]) {
  for (const locale of ["en", "ja"] as const) {
    for (const state of ["failed", "exhausted", "unknown", "unavailable"] as const) {
      test(`read-only ${state} progress ${locale} at ${width}px`, async ({ page }) => {
        // Given
        const { fixture } = await ownerJobsFixture("openrouter", true)
        const { storage } = fixture
        const execution = storage.execution
        const now = new Date().toISOString()
        const job = execution.claimNextJob({
          token: "qa",
          now,
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        })
        if (job?.state !== "running") throw new TypeError("Synthetic claim missing")
        const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
        switch (state) {
          case "failed":
          case "unavailable":
            execution.failProviderJob({
              lease,
              code: "question-revision-conflict",
              retryable: false,
            })
            if (state === "unavailable") {
              const setup = storage.sources.getSetup(job.setupRevisionId)
              if (!setup) throw new TypeError("Synthetic setup missing")
              storage.sources.appendSetup({
                record: { ...setup, id: "replacement-setup" },
                parentRevisionId: setup.id,
              })
            }
            break
          case "exhausted":
            for (const index of [0, 1]) {
              const attemptId = `qa-attempt-${index}`
              execution.reserveAttempt({ ...lease, attemptId, preparedAt: now })
              execution.markAttemptDispatching({ ...lease, attemptId, dispatchedAt: now })
              execution.recordAttemptReceipt({
                ...lease,
                attemptId,
                receivedAt: now,
                responseBody: new TextEncoder().encode(
                  JSON.stringify({
                    kind: "output",
                    text: "{}",
                    usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
                  }),
                ),
                usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
              })
            }
            expect(
              execution.reserveAttempt({ ...lease, attemptId: "over-budget", preparedAt: now })
                .kind,
            ).toBe("budget-exhausted")
            break
          case "unknown":
            execution.reserveAttempt({ ...lease, attemptId: "unknown-attempt", preparedAt: now })
            execution.markAttemptDispatching({
              ...lease,
              attemptId: "unknown-attempt",
              dispatchedAt: now,
            })
            execution.pauseUnknownProviderJob(lease)
            break
          default:
            throw new TypeError(`Unexpected fixture state: ${state satisfies never}`)
        }
        const counts = storage.counts()
        const saved = execution.getJob(job.id)
        const attempts = execution.listAttempts(job.runId)
        const writes: string[] = []
        const external: string[] = []
        const errors: string[] = []
        page.on("pageerror", (error) => errors.push(error.name))
        await page.route("**/*", (route) => {
          const request = route.request()
          if (new URL(request.url()).origin !== fixture.origin) {
            external.push(new URL(request.url()).hostname)
            return route.abort()
          }
          if (request.method() !== "GET") {
            writes.push(request.method())
            return route.abort()
          }
          return route.continue()
        })
        try {
          await page.setViewportSize({ width, height: 900 })
          // When
          await page.goto(`${fixture.origin}/jobs?setup=setup-jobs&lang=${locale}`)
          await expect(
            page.getByRole("heading", {
              name: locale === "ja" ? "学習の進行状況" : "Study progress",
              exact: true,
            }),
          ).toBeVisible()
          await page
            .getByRole("button", {
              name: locale === "ja" ? "状態を更新" : "Refresh status",
              exact: true,
            })
            .click()
          // Then
          switch (state) {
            case "failed":
              await expect(
                page.getByText("question-revision-conflict", { exact: true }),
              ).toBeVisible()
              await expect(
                page.getByRole("button", {
                  name: locale === "ja" ? "再試行を承認" : "Approve retry",
                  exact: true,
                }),
              ).toBeDisabled()
              await expect(
                page.getByText(
                  locale === "ja"
                    ? /新しい設定を作成して「送信」/
                    : /create a fresh setup and explicitly choose Send/,
                ),
              ).toBeVisible()
              break
            case "exhausted":
              await expect(page.getByText("budget-exhausted", { exact: false })).toBeVisible()
              await expect(
                page.getByText(
                  locale === "ja" ? /以前の試行が消去/ : /does not restore provider allowance/,
                ),
              ).toBeVisible()
              break
            case "unknown":
              await expect(
                page.getByRole("heading", {
                  name: locale === "ja" ? "結果を確認できません" : "Outcome unknown",
                  exact: true,
                }),
              ).toBeVisible()
              await expect(page.getByRole("checkbox")).toHaveCount(2)
              break
            case "unavailable":
              await expect(
                page.getByText(
                  locale === "ja"
                    ? /現在の承認済み設定には作業がありません/
                    : /No jobs on a current approved setup/,
                ),
              ).toBeVisible()
              await expect(
                page.getByRole("button", {
                  name: locale === "ja" ? "再試行を承認" : "Approve retry",
                  exact: true,
                }),
              ).toHaveCount(0)
              break
            default:
              throw new TypeError(`Unexpected fixture state: ${state satisfies never}`)
          }
          await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
            .toBe(true)
          const pane = page.locator(".desk-main")
          const metrics = await pane.evaluate((element) => ({
            height: element.clientHeight,
            total: element.scrollHeight,
            horizontalOverflow: element.scrollWidth > element.clientWidth + 1,
          }))
          expect(metrics.horizontalOverflow).toBe(false)
          if (evidence) {
            await mkdir(evidence, { recursive: true })
            const frames: { readonly path: string; readonly top: number }[] = []
            const maximum = metrics.total - metrics.height
            const step = Math.max(1, Math.floor(metrics.height * 0.8))
            for (let top = 0; ; top = Math.min(maximum, top + step)) {
              await pane.evaluate((element, offset) => {
                element.scrollTop = offset
              }, top)
              const path = `${evidence}/${state}-${locale}-${width}-scroll-${frames.length}.png`
              await page.screenshot({ path })
              frames.push({ path, top })
              if (top >= maximum) break
            }
            await writeFile(
              `${evidence}/${state}-${locale}-${width}.json`,
              JSON.stringify({ width, height: 900, state, locale, metrics, frames }, null, 2),
            )
          }
          expect(storage.counts()).toEqual(counts)
          expect(execution.getJob(job.id)).toEqual(saved)
          expect(execution.listAttempts(job.runId)).toEqual(attempts)
          expect(writes).toEqual([])
          expect(external).toEqual([])
          expect(errors).toEqual([])
        } finally {
          await page.context().close()
          await fixture.close()
        }
      })
    }
  }
}
