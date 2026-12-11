import { execFileSync } from "node:child_process"
import { EventEmitter, once } from "node:events"
import { chromium, type Page, expect as visible } from "@playwright/test"
import { interviewFixture } from "@reading-studio/server/interview-fixture"
import { expect, it } from "vitest"
import { anonymousLocal } from "../e2e/anonymous-local.ts"

async function withOwnedInterview(verify: (page: Page, studyId: string) => Promise<void>) {
  execFileSync("bun", ["run", "--cwd", "apps/studio", "build"], { stdio: "pipe" })
  const browser = await chromium.launch()
  const fixture = await interviewFixture({ studioAssets: true })
  const page = await browser.newPage()
  const { origin } = fixture
  try {
    await anonymousLocal(page, fixture, "/?lang=en")
    const studyId = fixture.definition.studyId
    await page.getByLabel("Selected study", { exact: true }).selectOption(studyId)
    const selected = page.waitForResponse((response) =>
      response.url().endsWith("/api/library-selection"),
    )
    await page.getByRole("button", { name: "Select study", exact: true }).click()
    expect((await selected).status()).toBe(200)
    expect((await page.request.get(`${origin}/api/interviews/${studyId}`)).status()).toBe(200)
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        }),
    )
    await verify(page, studyId)
  } finally {
    await fixture.close()
    await browser.close()
  }
}

it("TEN-16 S1 F6 retains keyboard desk focus after actual interview controls settle", async () => {
  await withOwnedInterview(async (page) => {
    const control = page
      .getByRole("navigation", { name: "Reading route" })
      .getByRole("button", { name: /Reference desk/ })
    await control.focus()
    await page.keyboard.press("Enter")
    await visible(page.getByLabel("Your own response")).toBeVisible()
    await visible(page.getByLabel("Listen before interpreting", { exact: true })).toBeVisible()
    await visible(page.locator("#desk-title")).toBeFocused()
    await visible(page.getByRole("main")).toHaveCount(1)
  })
}, 300_000)

it("TEN-16 S1 F6 preserves user focus through real prerequisite completion and later reads", async () => {
  await withOwnedInterview(async (page, studyId) => {
    const continuation = new EventEmitter()
    const received = once(continuation, "received")
    let delayed = false
    await page.route(`**/api/interviews/${studyId}`, async (request) => {
      if (!delayed) {
        delayed = true
        const release = once(continuation, "release")
        continuation.emit("received")
        await release
      }
      await request.continue()
    })
    try {
      const control = page
        .getByRole("navigation", { name: "Reading route" })
        .getByRole("button", { name: /Reference desk/ })
      await control.focus()
      await page.keyboard.press("Enter")
      await received
      await visible(page.getByRole("main")).toHaveCount(1)
      const selector = page.getByLabel("Selected study", { exact: true })
      await selector.focus()
      await visible(selector).toBeFocused()
      continuation.emit("release")
      await visible(page.getByLabel("Your own response")).toBeVisible()
      await visible(selector).toBeFocused()
      await visible(page.getByRole("main")).toHaveCount(1)
      const input = page.getByLabel("Your own response")
      await input.focus()
      const origin = new URL(page.url()).origin
      expect((await page.request.get(`${origin}/api/interviews/${studyId}`)).status()).toBe(200)
      expect((await page.request.get(`${origin}/api/library-context`)).status()).toBe(200)
      await visible(input).toBeFocused()
    } finally {
      continuation.emit("release")
      await page.unrouteAll({ behavior: "wait" })
    }
  })
}, 300_000)
