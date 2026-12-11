import { readFile, writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { anonymousLocal, proxyAnonymousApi, selectAnonymousStudy } from "./anonymous-local.ts"
import { historicalPublicationFixture } from "./historical-publication-fixture.ts"

test.describe("React publication approval", () => {
  let fixture: Awaited<ReturnType<typeof historicalPublicationFixture>>
  let browserErrors: string[]
  test.beforeEach(async ({ page }) => {
    browserErrors = []
    page.on("pageerror", (error) => browserErrors.push(error.message))
    fixture = await historicalPublicationFixture()
    await anonymousLocal(page, fixture)
    await proxyAnonymousApi(page, fixture)
    await selectAnonymousStudy(page)
    await page.route(/\/publication-artifacts\/.*$/, async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== "http://127.0.0.1:4173" && url.origin !== fixture.origin)
        throw new TypeError("Unexpected publication artifact origin")
      await route.fulfill({
        response: await route.fetch({ url: `${fixture.origin}${url.pathname}${url.search}` }),
      })
    })
  })
  test.afterEach(async ({ page }, testInfo) => {
    try {
      const errors = testInfo.outputPath("browser-errors.json")
      await writeFile(errors, JSON.stringify(browserErrors))
      await testInfo.attach("browser-errors", { path: errors, contentType: "application/json" })
      if (testInfo.status !== testInfo.expectedStatus) {
        const html = testInfo.outputPath("publication-page.html")
        await writeFile(html, await page.content())
        await testInfo.attach("publication-page", { path: html, contentType: "text/html" })
      }
    } finally {
      await fixture.close()
    }
  })

  for (const width of [375, 768, 1280]) {
    test(`approves reviewed content and retains versioned files at ${width}px`, async ({
      page,
    }, testInfo) => {
      // Given: the cleaned projection has passed evidence and privacy review.
      await page.setViewportSize({ width, height: 900 })
      await page.goto("http://127.0.0.1:4173/publications/study-fixture")
      await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeEnabled()
      // When: publication is explicitly approved and files are generated.
      await page.getByRole("button", { name: "Publish", exact: true }).click()
      await page.getByRole("button", { name: "Generate approved files" }).click()
      // Then: only explicitly approved local versions are offered.
      await expect(page.getByRole("link", { name: "Download HTML" })).toBeVisible()
      await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible()
      await page.screenshot({
        path: testInfo.outputPath(`react-publication-${width}.png`),
        fullPage: true,
      })
      for (const format of ["HTML", "PDF"]) {
        const downloadEvent = page.waitForEvent("download")
        await page.getByRole("link", { name: `Download ${format}` }).click()
        const download = await downloadEvent
        expect(download.suggestedFilename()).toMatch(
          new RegExp(`^publication-.+\\.${format.toLowerCase()}$`),
        )
        const target = await download.path()
        if (!target) throw new TypeError("Missing actual publication download")
        const bytes = await readFile(target)
        expect(bytes.length).toBeGreaterThan(100)
        expect(bytes.toString()).toContain(format === "PDF" ? "%PDF-" : "Ask a colleague")
        expect(bytes.toString()).not.toContain("Mira Canarystone")
        if (format === "HTML") expect(bytes.toString()).toContain("何を聞いたか相手に尋ねる。")
      }
      await page.getByRole("button", { name: "Keep private", exact: true }).click()
      await expect(page.getByRole("status")).toContainText("Kept private")
      await expect(page.getByRole("heading", { name: /Old version/ })).toBeVisible()
      await expect(page.getByRole("link", { name: "Download HTML" })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    })
  }
})
