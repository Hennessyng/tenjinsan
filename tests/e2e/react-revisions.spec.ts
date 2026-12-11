import { expect, test } from "@playwright/test"
import { anonymousLocal, proxyAnonymousApi, selectAnonymousStudy } from "./anonymous-local.ts"
import { attachBrowserManaged, browserManagedOptions } from "./anonymous-managed-setup.ts"
import { briefFixture } from "./brief-fixture.ts"

test.describe("React revisions and provider choice", () => {
  let fixture: Awaited<ReturnType<typeof briefFixture>>
  test.beforeEach(async ({ page }) => {
    fixture = attachBrowserManaged(await briefFixture(browserManagedOptions))
    await anonymousLocal(page, fixture)
    await proxyAnonymousApi(page, fixture)
    await selectAnonymousStudy(page)
  })
  test.afterEach(async () => {
    await fixture.close()
  })

  for (const width of [375, 768, 1280]) {
    test(`re-reviews a historical route and requires fresh local consent at ${width}px`, async ({
      page,
    }, testInfo) => {
      // Given: a current study and its provider settings.
      await page.setViewportSize({ width, height: 900 })
      await page.goto("http://127.0.0.1:4173/revisions/study-fixture")
      await expect(
        page.getByRole("heading", { name: "Study revisions", exact: true }),
      ).toBeVisible()
      // When: historical settings lead to the separate current Setup review.
      await expect(page.getByRole("combobox", { name: "Provider and model /" })).toHaveCount(0)
      await page.getByRole("link", { name: "Re-review with local ChatGPT", exact: true }).click()
      await page.getByRole("button", { name: "Review transmission", exact: true }).click()
      // Then: no grant or job is created until consent is explicit.
      await expect(
        page.getByRole("heading", { name: "Review transmission", exact: true }),
      ).toBeVisible()
      await page.screenshot({
        path: testInfo.outputPath(`react-revisions-${width}.png`),
        fullPage: true,
      })
      expect(fixture.storage.sources.getSetup("setup-brief")?.analysis.provider).toBe("openai")
      expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0 })
      await page.getByRole("button", { name: "Send", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Consent saved", exact: true })).toBeVisible()
      await expect(
        page.getByRole("status").filter({ hasText: "existing question bank" }),
      ).toBeVisible()
      expect(fixture.storage.counts()).toMatchObject({ grants: 1, jobs: 0 })
      await page.goto("http://127.0.0.1:4173/revisions/study-fixture")
      await expect(page.getByRole("heading", { name: /Old setup version/ })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    })
  }

  test("forks an independent lens without transferring consent", async ({ page }) => {
    await page.goto("http://127.0.0.1:4173/revisions/study-fixture")
    await page.getByRole("button", { name: "Fork a second lens", exact: true }).click()
    await expect(page).not.toHaveURL("http://127.0.0.1:4173/revisions/study-fixture")
    const forkId = new URL(page.url()).pathname.split("/").at(-1)
    if (!forkId) throw new TypeError("Missing fork identity")
    await selectAnonymousStudy(page, forkId)
    await page.goto(`http://127.0.0.1:4173/revisions/${forkId}`)
    await expect(page.getByRole("heading", { name: "Forked study", exact: true })).toBeVisible()
    expect(forkId).not.toBe("study-fixture")
    await expect(page.getByRole("status")).toContainText("Fresh consent required")
    expect(fixture.storage.counts().grants).toBe(0)
  })
})
