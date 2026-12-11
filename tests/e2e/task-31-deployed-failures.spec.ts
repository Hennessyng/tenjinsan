import { expect, test } from "@playwright/test"
import {
  assertNoLocalExecution,
  assertUnknownLocalCapacity,
  saveLocalRefusal,
  withLocalRefusal,
} from "./local-refusal-journey.ts"

test("local legacy proposal requires re-review before any provider attempt", async ({ page }) => {
  test.setTimeout(90_000)
  await withLocalRefusal(page, async (app) => {
    // Given
    const legacy = app.proposals.legacy
    const before = app.storage.counts()
    for (const [provider, model] of [
      ["openrouter", "gpt-4.1-mini"],
      ["anthropic", "claude-sonnet-4-6"],
    ]) {
      const refused = await app.post(`/api/study-setup/${app.revision}`, { provider, model })
      expect(refused.status()).toBe(400)
      expect(await refused.json()).toEqual({ error: "Unsupported model" })
    }
    expect(app.storage.counts()).toEqual(before)
    await page.goto(`${app.origin}/sources/${app.revision}/setup/${legacy.id}`)
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
    await expect(
      page.getByRole("link", { name: "Re-review with local ChatGPT", exact: true }),
    ).toBeVisible()
    // When
    const denied = await app.post(`/api/study-setup/${app.revision}/${legacy.id}`, {
      decision: "send",
    })
    const refusal: unknown = await denied.json()
    // Then
    expect(denied.status()).toBe(409)
    expect(refusal).toEqual({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl: `/sources/${app.revision}/setup`,
    })
    expect(app.storage.sources.getSetup(legacy.id)).toEqual(legacy)
    expect(app.storage.sources.getGrant(`grant-${legacy.id}`)).toBeNull()
    await assertNoLocalExecution(app)
    await saveLocalRefusal("route-refusal.json", {
      outcome: "blocked",
      http: denied.status(),
      refusal,
      counts: app.storage.counts(),
    })
  })
})

test("local unverified capacity can be cancelled without activating consent or rewriting history", async ({
  page,
}) => {
  test.setTimeout(90_000)
  await withLocalRefusal(page, async (app) => {
    // Given
    const { candidate, failure } = await assertUnknownLocalCapacity(app)
    const legacy = app.proposals.legacy
    await page.goto(`${app.origin}/sources/${app.revision}/setup/${candidate.id}`)
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
    // When
    await page.getByRole("button", { name: "Cancel", exact: true }).focus()
    await page.keyboard.press("Enter")
    // Then
    await expect(
      page.getByRole("heading", { name: "Transmission cancelled", exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText("No cloud work was queued. This draft cannot authorize transmission.", {
        exact: true,
      }),
    ).toBeVisible()
    const revoked = app.storage.sources.getGrant(`grant-${candidate.id}`)
    expect(revoked).toMatchObject({ kind: "revoked", setupRevisionId: candidate.id })
    const retry = await app.post(`/api/study-setup/${app.revision}/${candidate.id}`, {
      decision: "send",
    })
    expect(retry.status()).toBe(409)
    expect(await retry.json()).toEqual({ error: "Setup unavailable" })
    expect(app.storage.sources.getGrant(`grant-${candidate.id}`)).toEqual(revoked)
    expect(app.storage.sources.getSetup(legacy.id)).toEqual(legacy)
    expect(app.storage.sources.getSetup(candidate.id)).toEqual(candidate)
    await assertNoLocalExecution(app, 1)
    await page.screenshot({ path: test.info().outputPath("local-cancelled.png"), fullPage: true })
    await saveLocalRefusal("cancelled-refusal.json", {
      outcome: "cancelled-after-refusal",
      failure,
      revoked,
      retryHTTP: retry.status(),
      counts: app.storage.counts(),
    })
  })
})
