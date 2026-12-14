import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { expect, it } from "vitest"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import { discoveryApp, library } from "../acceptance/ten38-library.ts"

it("opens a page-two hit from Setup with exact neighboring context", async () => {
  const root = await mkdtemp(join(tmpdir(), "ten39-"))
  const text = Array.from({ length: 40 }, (_, i) => `Shelter 避難所 supports entry ${i}.`).join(" ")
  const book = await library([text])
  const origin = "http://127.0.0.1:8787"
  const app = discoveryApp(book.storage, "owner-1", {
    studioAssets: loadStudioAssets("apps/studio/dist"),
  })
  const foreign = discoveryApp(book.storage, "another-owner")
  const other = await library(["Another book."])
  const changedBook = discoveryApp(other.storage)
  let bookChanged = false
  let ownerChanged = false
  let searches = 0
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
      const discovery = url.pathname.startsWith("/api/discovery/")
      if (discovery && post) searches++
      const server = discovery ? (ownerChanged ? foreign : bookChanged ? changedBook : app) : app
      const response = await server.request(url.href, {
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
      for (const lang of ["ja", "en"]) {
        await page.goto(
          `${path}?lang=${lang}&studyId=${book.setup.studyId}&editionId=${book.setup.editionId}`,
        )
        const comparison = page.locator(".local-comparison")
        await comparison.locator("summary").press("Enter")
        const sizing = comparison.locator(".local-sizing")
        await sizing.getByText(lang === "ja" ? /実測した入力/ : /Measured inputs/).waitFor()
        await sizing.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `sizing-${lang}-${width}.png`) })
        const notice = comparison.getByText(
          lang === "ja" ? /送信許可ではありません/ : /not Send approval/,
        )
        await notice.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `estimate-${lang}-${width}.png`) })
        expect(await comparison.locator("tr").count()).toBe(3)
        expect(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await comparison.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `comparison-${lang}-${width}.png`) })
      }
      for (const lang of ["en", "ja"]) {
        if (lang === "ja") await page.goto(page.url().replace("lang=en", "lang=ja"))
        const panel = page.locator(".book-discovery")
        await panel.locator("summary").press("Enter")
        const query = lang === "ja" ? "避難所" : "shelter"
        await panel.getByRole("searchbox").fill(query)
        await panel.getByRole("searchbox").press("Enter")
        const next = panel.getByRole("button", {
          name: lang === "ja" ? "次へ" : "Next results",
          exact: true,
        })
        await next.press("Enter")
        const later = panel.locator('ol[start="21"]')
        await later.waitFor()
        expect(await later.evaluate((el) => document.activeElement === el)).toBe(true)
        expect(await later.locator("li").count()).toBe(20)
        expect(await next.isDisabled()).toBe(true)
        await panel
          .getByRole("button", { name: lang === "ja" ? "前へ" : "Previous results", exact: true })
          .press("Enter")
        const earlier = panel.locator('ol[start="1"]')
        await earlier.waitFor()
        expect(await earlier.evaluate((el) => document.activeElement === el)).toBe(true)
        await next.press("Enter")
        await later.waitFor()
        expect(await later.evaluate((el) => document.activeElement === el)).toBe(true)
        for (const kind of ["search", "related", "graph"]) {
          if (kind === "related") {
            await later.locator("li button").first().press("Enter")
            await earlier.waitFor()
            await next.press("Enter")
          }
          if (kind === "graph") {
            await panel
              .getByRole("button", { name: lang === "ja" ? "関係の候補" : "Candidate links" })
              .press("Enter")
            await panel.locator("li strong").filter({ hasText: /→/ }).first().waitFor()
          }
          const list = kind === "graph" ? earlier : later
          const hit = list.locator("li").nth(6)
          const expected = await hit.locator("blockquote").textContent()
          await hit.evaluate((el) => el.scrollIntoView({ block: "center" }))
          const link = hit.locator("a")
          const position = () => link.evaluate((el) => Math.round(el.getBoundingClientRect().top))
          const before = await position()
          const requests = searches
          await link.press("Enter")
          expect(await page.locator("mark").textContent()).toBe(expected)
          expect(await page.locator("mark").locator("..").textContent()).toContain(text)
          await page.screenshot({ path: join(root, `span-${kind}-${lang}-${width}.png`) })
          await page.goBack()
          await link.waitFor()
          await page.waitForFunction(() => document.activeElement?.matches(".book-discovery li a"))
          expect(await link.evaluate((el) => el === document.activeElement)).toBe(true)
          expect(await hit.locator("blockquote").textContent()).toBe(expected)
          expect(Math.abs((await position()) - before)).toBeLessThanOrEqual(2)
          expect(await panel.getByRole("searchbox").inputValue()).toBe(query)
          const stored = await page.evaluate(() =>
            JSON.stringify([history.state, localStorage, sessionStorage, location.href]),
          )
          expect(stored).not.toContain(query)
          expect(searches).toBe(requests)
          await page.screenshot({ path: join(root, `back-${kind}-${lang}-${width}.png`) })
        }
      }
    }
    for (const change of ["owner", "book"]) {
      await page.locator(".book-discovery li a").first().press("Enter")
      await page.locator("mark").waitFor()
      ownerChanged = change === "owner"
      bookChanged = change === "book"
      const denied = page.waitForResponse((r) => r.url().includes("return=1"))
      await page.goBack()
      expect((await denied).status()).toBe(404)
      expect(await page.locator(".book-discovery li").count()).toBe(0)
      ownerChanged = false
      bookChanged = false
      await page.locator(".book-discovery summary").press("Enter")
      const box = page.getByRole("searchbox")
      expect(await box.inputValue()).toBe("")
      await box.fill("shelter")
      await box.press("Enter")
    }
    await page.locator(".book-discovery li a").first().press("Enter")
    await page.locator("mark").waitFor()
    book.storage.sources.appendSetup({
      parentRevisionId: book.setup.id,
      record: { ...book.setup, id: "newer-setup" },
    })
    await page.goBack()
    await page.locator(".workspace-error").waitFor()
    expect(await page.locator(".book-discovery li").count()).toBe(0)
    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  } catch (error) {
    const tab = browser.contexts()[0]?.pages()[0]
    await tab?.screenshot({ path: join(root, "failure.png") })
    throw error
  } finally {
    await browser.close()
    await other.close()
    await book.close()
  }
}, 90000)
