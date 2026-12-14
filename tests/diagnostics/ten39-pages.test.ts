import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { expect, it } from "vitest"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import { discoveryApp, library } from "../acceptance/ten38-library.ts"

it("opens a page-two hit from Setup with exact neighboring context", async () => {
  const root = await mkdtemp(join(tmpdir(), "ten39-"))
  const text = Array.from({ length: 40 }, (_, i) => `Shelter entry ${i}.`).join(" ")
  const book = await library([text])
  const origin = "http://127.0.0.1:8787"
  const app = discoveryApp(book.storage, "owner-1", {
    studioAssets: loadStudioAssets("apps/studio/dist"),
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
        (url.pathname.startsWith("/api/discovery/") || url.pathname === "/api/library-selection")
      if (request.method() !== "GET" && !post) return route.abort()
      const response = await app.request(url.href, {
        method: request.method(),
        headers: { ...(await request.allHeaders()), origin },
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
    console.info("Paging captures", root)
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      const [review] = await Promise.all([
        page.waitForResponse((r) => r.url().includes("/api/study-setup/")),
        page.goto(
          `${path}?lang=en&studyId=${book.setup.studyId}&editionId=${book.setup.editionId}`,
        ),
      ])
      expect(review.status()).toBe(200)
      const panel = page.locator(".book-discovery")
      await panel.locator("summary").press("Enter")
      await panel.getByRole("searchbox").fill("shelter")
      await panel.getByRole("searchbox").press("Enter")
      const next = panel.getByRole("button", { name: "Next results" })
      await next.press("Enter")
      const later = panel.locator('ol[start="21"]')
      await later.waitFor()
      expect(await later.evaluate((el) => document.activeElement === el)).toBe(true)
      expect(await later.locator("li").count()).toBe(20)
      expect(await next.isDisabled()).toBe(true)
      await panel.getByRole("button", { name: "Previous results" }).press("Enter")
      const earlier = panel.locator('ol[start="1"]')
      await earlier.waitFor()
      expect(await earlier.evaluate((el) => document.activeElement === el)).toBe(true)
      await next.press("Enter")
      await later.waitFor()
      expect(await later.evaluate((el) => document.activeElement === el)).toBe(true)
      const hit = later.locator("li").first()
      const expected = await hit.locator("blockquote").textContent()
      await hit.evaluate((el) => el.scrollIntoView({ block: "center" }))
      await page.screenshot({ path: join(root, `page2-${width}.png`) })
      await hit.locator("a").press("Enter")
      expect(await page.locator("mark").textContent()).toBe(expected)
      expect(await page.locator("mark").locator("..").textContent()).toContain(text)
      await page.screenshot({ path: join(root, `span-${width}.png`) })
    }
    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  } finally {
    await browser.close()
    await book.close()
  }
}, 45000)
