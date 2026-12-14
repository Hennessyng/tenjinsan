import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { createApp } from "@reading-studio/server/app"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { expect, it } from "vitest"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook } from "../acceptance/ten28-book.ts"

it("shows a persistent local recovery pause without Send in both languages", async () => {
  const book = await importBook("image")
  book.storage.sources.appendGrant({
    ...completeGraphFixtures("openrouter").grant,
    id: `grant-${book.setup.id}`,
    setupRevisionId: book.setup.id,
    categories: ["book-text", "derived-study-material", "reader-context"],
    destination: bookFixtureCapacity.destination,
  })
  const root = await mkdtemp(join(tmpdir(), "ten33-recovery-"))
  console.info("Synthetic recovery", root)
  const origin = "http://127.0.0.1:8787"
  const app = createApp({
    serverHost: "127.0.0.1",
    reviewStorage: book.storage,
    sources: book.storage.sources,
    libraryOwnerId: "owner-1",
    studioAssets: loadStudioAssets("apps/studio/dist"),
    security: {
      trustedOrigins: [origin],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  })
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" })
    page.setDefaultTimeout(5000)
    await page.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      const post =
        request.method() === "POST" &&
        (url.pathname.endsWith("/recovery") || url.pathname === "/api/library-selection")
      if (!post && request.method() !== "GET") return route.abort()
      const response = await app.request(url.href, {
        method: request.method(),
        headers: { ...(await request.allHeaders()), origin, "content-type": "application/json" },
        ...(post ? { body: request.postData() ?? "" } : {}),
      })
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      })
    })
    const path = `${origin}/sources/${book.normalization.id}/setup/${book.setup.id}`
    await page.goto(`${origin}/sources`)
    await page.getByLabel("Selected study", { exact: true }).selectOption(book.setup.studyId)
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/library-selection")),
      page.getByRole("button", { name: "Select study", exact: true }).click(),
    ])
    const study = `studyId=${book.setup.studyId}&editionId=${book.setup.editionId}`
    for (const lang of ["en", "ja"]) {
      await page.goto(`${origin}/sources/${book.normalization.id}/setup?${study}&lang=${lang}`)
      const comparison = page.locator(".local-comparison")
      await comparison.locator("summary").press("Enter")
      const loss = comparison.getByRole("note")
      expect(await loss.textContent()).toContain(
        lang === "ja" ? "画像の出現 1 回" : "Image occurrences: 1",
      )
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await loss.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `loss-${lang}-${width}.png`) })
      }
    }
    await page.goto(`${path}?${study}&lang=en`)
    const field = page.locator('textarea[name="text"]')
    await field.fill("Check the label")
    await page.getByRole("button", { name: "Save local note" }).press("Enter")
    await page.getByText("Paused for recovery").waitFor()
    for (const lang of ["ja", "en"]) {
      await page.goto(`${path}?${study}&lang=${lang}`)
      await page.getByText(lang === "ja" ? "復元のため一時停止中" : "Paused for recovery").waitFor()
      expect(await field.inputValue()).toBe("Check the label")
      expect(await page.getByRole("button", { name: /^(Send|送信)$/u }).count()).toBe(0)
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        const notice = page.locator(".recovery-panel > p").first()
        await notice.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `${lang}-${width}-notice.png`) })
        await field.evaluate((el) => el.scrollIntoView({ block: "center" }))
        expect(await field.evaluate((el) => getComputedStyle(el).borderTopWidth)).not.toBe("0px")
        await page.screenshot({ path: join(root, `${lang}-${width}.png`) })
      }
    }
    await page.getByRole("button", { name: "Abandon recovery" }).press("Enter")
    await page.getByText("Start fresh Setup").waitFor()
    expect(book.storage.sources.listActiveGrants()).toEqual([])
    expect(book.storage.counts()).toMatchObject({ grants: 1, attempts: 0, jobs: 0 })
  } finally {
    await browser.close()
    await book.close()
  }
}, 30000)
