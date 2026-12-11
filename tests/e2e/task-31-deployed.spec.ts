import { expect, test } from "@playwright/test"
import {
  assertNoLocalExecution,
  assertUnknownLocalCapacity,
  saveLocalRefusal,
  withLocalRefusal,
} from "./local-refusal-journey.ts"

test("ordinary local launcher imports a synthetic source before strict capacity refusal", async ({
  page,
}) => {
  test.setTimeout(90_000)
  await withLocalRefusal(page, async (app) => {
    // Given / When
    const { candidate, failure } = await assertUnknownLocalCapacity(app)
    await page.goto(`${app.origin}/sources/${app.revision}/setup/${candidate.id}`)
    // Then
    await expect(
      page.getByRole("heading", { name: "Review transmission", exact: true }),
    ).toBeVisible()
    await expect(page.getByRole("status").filter({ hasText: "capacity-unknown" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
    await expect(page.getByRole("heading", { name: "Consent saved", exact: true })).toHaveCount(0)
    await page.screenshot({
      path: test.info().outputPath("local-capacity-review.png"),
      fullPage: true,
    })
    await page.goto(`${app.origin}/jobs?setup=${candidate.id}`)
    await expect(page.getByRole("heading", { name: "Study progress", exact: true })).toBeVisible()
    await expect(page.getByText(/No jobs on a current approved setup/)).toBeVisible()
    await expect(page.getByRole("link", { name: /Download (HTML|PDF)/ })).toHaveCount(0)
    await page.screenshot({
      path: test.info().outputPath("local-not-started-status.png"),
      fullPage: true,
    })
    const publish = await app.post(`/api/publications/${app.proposals.study.id}`, {
      action: "publish",
      expectedId: "missing-review",
    })
    expect(publish.status()).toBe(404)
    await assertNoLocalExecution(app)
    await saveLocalRefusal("local-journey.json", {
      outcome: "blocked",
      transmission: failure.coverage.transmission,
      publicationHTTP: publish.status(),
      counts: app.storage.counts(),
    })
  })
})
