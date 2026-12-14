import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect, it } from "vitest"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import { bookFixtureTurns } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook, inventory, RulesAdapter } from "../acceptance/ten28-book.ts"
import { exerciseNormalV4 } from "../acceptance/ten29/normal-v4-fixture.ts"
import { checkDirections } from "./ten42-controls.ts"

const origin = "http://127.0.0.1:8787"
const captures = await mkdtemp(join(tmpdir(), "ten28-reader-"))
console.info("Reader captures", captures)

it.each(["correct", "wrong", "interrupt"] as const)(
  "shows the %s strict result through Study progress without generation",
  async (scenario) => {
    // Given
    const book = await importBook()
    const browser = await chromium.launch({
      chromiumSandbox: true,
      args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
    })
    try {
      const adapter = new RulesAdapter(scenario)
      const result = await exerciseNormalV4(book, adapter)
      if (result.kind !== "processed") throw new TypeError("Synthetic setup refused")
      expect(adapter.mapped.map((part) => part.text)).toEqual(inventory)
      if (scenario === "interrupt") expect(adapter.stages).not.toContain("book-synthesis")
      else expect(adapter.synthesisParts).toEqual(result.analysis.wholeBook?.parts.map((p) => p.id))
      expect(result.analysis.status).toBe(scenario === "correct" ? "successful" : "partial")
      const turns = bookFixtureTurns(book)
      const app = createProductionApplication({
        storage: book.storage,
        privateRoot: book.privateDataRoot,
        assets: loadStudioAssets("apps/studio/dist"),
        config: {
          databasePath: book.databasePath,
          host: "127.0.0.1",
          port: 8787,
          trustedOrigins: [origin],
          trustProxy: false,
        },
      })
      const errors: string[] = []
      const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce" })
      page.setDefaultTimeout(5000)
      page.on("pageerror", (error) => errors.push(error.message))
      await page.route("**/*", async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const local =
          request.method() === "POST" &&
          (/^\/api\/(checked-summaries|discovery)\//u.test(url.pathname) ||
            url.pathname === "/api/library-selection")
        if (url.origin !== origin || (request.method() !== "GET" && !local)) {
          errors.push(`${request.method()} ${url.pathname}`)
          return route.abort()
        }
        const response = await app.request(url.href, {
          headers: { ...(await request.allHeaders()), origin },
          ...(local ? { method: "POST", body: request.postData() ?? "" } : {}),
        })
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        })
      })
      const ledger = page.locator(".job-ledger")
      await page.goto(`${origin}/sources`)
      await page.getByLabel("Selected study", { exact: true }).selectOption(result.setup.studyId)
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/library-selection")),
        page.getByRole("button", { name: "Select study", exact: true }).click(),
      ])
      const reader = ledger.locator(".checked-reader")
      const trigger = reader.locator("summary").first()
      const capture = async (state: string) => {
        await page.evaluate(() => document.fonts.ready.then(() => true))
        const surface = state.startsWith("highlight-") ? page.locator("mark").locator("..") : reader
        expect(await surface.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        )
        await page.screenshot({ path: join(captures, `${state}.png`) })
      }
      // When
      for (const lang of ["en", "ja"]) {
        for (const width of [375, 768, 1280]) {
          const suffix = `${lang}-${width}`
          await page.setViewportSize({ width, height: 900 })
          await page.goto(`${origin}/jobs?setup=${result.setup.id}&lang=${lang}`)
          await ledger.locator(".job-entry").first().waitFor()
          expect(await reader.count()).toBe(1)
          const progress = ledger.locator(".primary-progress")
          await progress.locator("summary").first().press("Enter")
          await progress.locator("li").first().waitFor()
          expect(await progress.locator("li").count()).toBe(4)
          expect(await progress.textContent()).toContain(
            scenario === "interrupt" ? "111 / 150" : "150 / 150",
          )
          expect(await progress.locator("[data-verified=true]").count()).toBe(
            scenario === "correct" ? 1 : 0,
          )
          if (scenario === "interrupt") {
            await progress.getByText(lang === "en" ? /Uncertain: 39/ : /結果不明: 39/).waitFor()
            expect(await progress.locator("li").last().locator("blockquote").count()).toBe(0)
          }
          await progress
            .locator("p")
            .first()
            .evaluate((el) => el.scrollIntoView({ block: "center" }))
          await capture(`progress-${scenario}-${suffix}`)
          await progress.locator("li summary").first().press("Enter")
          await progress.locator("blockquote").first().waitFor()
          await capture(`notes-${scenario}-${suffix}`)
          await progress.locator("summary").first().press("Enter")
          const intro = ledger.getByText(
            lang === "en"
              ? /generated findings and original passages/
              : /生成された分析結果や原文の一部/,
          )
          await intro.waitFor()
          await intro.evaluate((el) => el.scrollIntoView({ block: "center" }))
          if (scenario === "correct") await capture(`intro-${suffix}`)
          await trigger.focus()
          await capture(`closed-${scenario}-${suffix}`)
          await trigger.press("Enter")
          expect(await trigger.textContent()).toBe(
            lang === "en" ? "Checked findings" : "原文と照合した分析結果",
          )
          // Then
          if (scenario !== "correct") {
            await reader.getByRole("alert").waitFor()
            expect(await reader.locator("blockquote,li").count()).toBe(0)
            expect(await reader.textContent()).not.toContain("Use RED inland")
            await capture(`blocked-${scenario}-${suffix}`)
            continue
          }
          const rule = reader.getByText("Use BLUE inland and GREEN on the coast.", { exact: true })
          await rule.waitFor()
          expect(await reader.locator(":scope > p").textContent()).toContain(
            lang === "en" ? "not images or content missed during extraction" : "画像や抽出漏れ",
          )
          const first = reader.locator("li").first()
          await rule.evaluate((el) => el.scrollIntoView({ block: "center" }))
          await capture(`read-${suffix}`)
          await first.locator("summary").press("Space")
          await first.locator("blockquote").first().waitFor()
          expect(await first.locator("blockquote").allTextContents()).toEqual(inventory)
          await first.locator("summary").evaluate((el) => el.scrollIntoView({ block: "start" }))
          await capture(`evidence-${suffix}`)
          await first
            .locator("blockquote")
            .last()
            .evaluate((el) => el.scrollIntoView({ block: "center" }))
          await capture(`appendix-${suffix}`)
          const text = await reader.textContent()
          await page.reload()
          await trigger.press("Enter")
          await rule.waitFor()
          expect(await reader.textContent()).toBe(text)
          await checkDirections(page, suffix, capture)
        }
      }
      if (scenario !== "wrong") {
        await page.locator(".primary-progress summary").first().press("Enter")
        await page.locator(".primary-progress li").first().waitFor()
        book.storage.sources.appendSetup({
          record: { ...result.setup, id: "replacement" },
          parentRevisionId: result.setup.id,
        })
        await reader.waitFor({ state: "detached" })
        await ledger.locator(".primary-progress").waitFor({ state: "detached" })
        expect(await ledger.textContent()).not.toContain("Use BLUE inland")
      }
      expect(errors).toEqual([])
      expect(bookFixtureTurns(book)).toEqual(turns)
    } finally {
      await browser.close()
      await book.close()
    }
  },
  90000,
)
