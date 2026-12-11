import { mkdir, readFile, writeFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import { anonymousLocal } from "./anonymous-local.ts"
import { historicalPublicationFixture } from "./historical-publication-fixture.ts"

test.describe("publication approval and versioned downloads", () => {
  test.describe.configure({ mode: "serial" })
  let fixture: Awaited<ReturnType<typeof historicalPublicationFixture>>
  let evidence: string
  test.beforeEach(async ({ page }, testInfo) => {
    fixture = await historicalPublicationFixture()
    evidence = testInfo.outputPath("task-28")
    await mkdir(evidence, { recursive: true })
    await anonymousLocal(page, fixture, fixture.path)
  })
  test.afterEach(async () => fixture.close())

  for (const width of [375, 768, 1280])
    test(`approves cleaned content and downloads both real formats at ${width}px`, async ({
      page,
    }) => {
      test.setTimeout(90_000)
      // Given
      await page.setViewportSize({ width, height: 900 })
      expect(await page.content()).not.toContain("Mira Canarystone")
      await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeEnabled()
      await page.screenshot({
        path: `${evidence}/review-${width}.png`,
        fullPage: true,
      })
      // When
      await page.getByRole("button", { name: "Publish", exact: true }).focus()
      await page.keyboard.press("Enter")
      await expect(page.getByRole("button", { name: "Generate approved files" })).toBeVisible()
      await page.screenshot({
        path: `${evidence}/queued-${width}.png`,
        fullPage: true,
      })
      await page.getByRole("button", { name: "Generate approved files" }).click()
      // Then
      await expect(page.getByRole("link", { name: "Download HTML" })).toBeVisible()
      await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible()
      for (const format of ["HTML", "PDF"]) {
        const pending = page.waitForEvent("download")
        await page.getByRole("link", { name: `Download ${format}` }).click()
        const download = await pending
        const path = await download.path()
        if (!path) throw new TypeError("Missing actual download")
        const bytes = await readFile(path)
        expect(bytes.length).toBeGreaterThan(100)
        expect(bytes.toString()).not.toContain("Mira Canarystone")
        expect(bytes.toString()).toContain(format === "PDF" ? "%PDF-" : "Ask a colleague")
        if (format === "HTML") expect(bytes.toString()).toContain("何を聞いたか相手に尋ねる。")
        if (width === 1280) await download.saveAs(`${evidence}/publication.${format.toLowerCase()}`)
        expect(download.suggestedFilename()).toMatch(
          new RegExp(`^publication-.+\\.${format.toLowerCase()}$`),
        )
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({
        path: `${evidence}/publication-${width}.png`,
        fullPage: true,
      })
      if (width === 1280) {
        await page.screenshot({
          path: `${evidence}/publication.png`,
          fullPage: true,
        })
        const snapshots = fixture.storage.publicationOutputs.list(fixture.lesson.studyId)
        await writeFile(
          `${evidence}/manifests.json`,
          JSON.stringify(
            snapshots.map(({ publication }) => ({
              id: publication.id,
              approval: publication.approval,
              outputs: fixture.storage.publicationOutputs.outputs(publication.id),
            })),
            null,
            2,
          ),
        )
      }
      await page.getByRole("button", { name: "Keep private", exact: true }).click()
      await expect(page.getByRole("status")).toContainText("Kept private")
      await expect(page.getByRole("heading", { name: /Old version/ })).toBeVisible()
      await expect(page.getByRole("link", { name: "Download HTML" })).toBeVisible()
      await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeDisabled()
      await page.screenshot({
        path: `${evidence}/stale-${width}.png`,
        fullPage: true,
      })
    })

  test("stale browser approval cannot publish after Revise", async ({ page, context }) => {
    // Given
    const stale = await context.newPage()
    try {
      await stale.goto(`${fixture.origin}${fixture.path}`)
      const publish = stale.getByRole("button", { name: "Publish", exact: true })
      await writeFile(`${evidence}/stale-before-revise.html`, await stale.content())
      await expect(publish).toBeEnabled()
      await stale.screenshot({ path: `${evidence}/stale-before-revise.png`, fullPage: true })
      await page.getByRole("button", { name: "Revise", exact: true }).click()
      await expect(
        page.getByRole("heading", { name: "Evidence and privacy", exact: true }),
      ).toBeVisible()
      await writeFile(`${evidence}/stale-after-revise.html`, await stale.content())
      expect(fixture.storage.counts().publications).toBe(0)
      // When
      const [response] = await Promise.all([
        stale.waitForResponse(
          (reply) => reply.request().method() === "POST" && reply.url().includes("/publications/"),
          { timeout: 10_000 },
        ),
        publish.click({ timeout: 10_000 }),
      ])
      // Then
      expect(response.status()).toBe(409)
      expect(fixture.storage.counts().publications).toBe(0)
      await writeFile(
        `${evidence}/stale-publish-result.json`,
        JSON.stringify(
          {
            http: response.status(),
            publications: fixture.storage.counts().publications,
            staleURL: stale.url(),
            mainURL: page.url(),
          },
          null,
          2,
        ),
      )
    } finally {
      await context.close()
    }
  })

  for (const width of [375, 768, 1280])
    test(`shows output errors without successful download links at ${width}px`, async ({
      page,
    }) => {
      // Given
      await page.setViewportSize({ width, height: 900 })
      await page.getByRole("button", { name: "Publish", exact: true }).click()
      const snapshot = fixture.storage.publicationOutputs.list(fixture.lesson.studyId)[0]
      if (!snapshot) throw new TypeError("Missing approval")
      for (const output of fixture.storage.publicationOutputs.outputs(snapshot.publication.id))
        fixture.storage.publicationOutputs.fail(output.id, "render-error")
      // When
      await page.reload()
      // Then
      await expect(page.getByText("HTML — Error", { exact: false })).toBeVisible()
      await expect(page.getByRole("link", { name: /Download/ })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({
        path: `${evidence}/error-${width}.png`,
        fullPage: true,
      })
      await page.getByRole("button", { name: "Revise", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Evidence and privacy" })).toBeVisible()
    })
})
