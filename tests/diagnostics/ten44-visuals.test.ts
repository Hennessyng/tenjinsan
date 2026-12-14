import { execFile } from "node:child_process"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { chromium } from "@playwright/test"
import { evidenceFixture } from "@reading-studio/server/evidence-fixture"
import { expect, it } from "vitest"
import { exportHtml } from "../../packages/export/html/index.ts"
import { exportPdf } from "../../packages/export/pdf/index.ts"
import { approved } from "../../packages/export/tests/fixture.ts"
import { visualLesson, visualScenes } from "../../packages/export/tests/visual-fixture.ts"

const root = await mkdtemp(join(tmpdir(), "ten44-"))
const revision = approved(visualLesson())
const run = promisify(execFile)
console.info("Visual evidence", root)

it("renders and rasterizes the reviewed synthetic PDF with qualifications", async () => {
  const file = join(root, "lesson.pdf")
  await writeFile(file, await exportPdf(revision, { ui: "en+ja" }))
  await run("pdftoppm", ["-png", "-scale-to", "1100", file, join(root, "page")])
  const { stdout } = await run("pdftotext", ["-layout", file, "-"])
  const text = stdout.replace(/\s/gu, "")
  for (const page of stdout.split("\f")) {
    const content = page.replace(/\s/gu, "")
    const claim = content.split("maycause")[1]
    if (claim) expect(claim).toContain("普遍的な法則ではない")
  }
  for (const term of [
    "qualifies",
    "maycause",
    "comparedwith",
    "comesbefore",
    "suggestednextstep",
    "主張の範囲",
    "水温の低下",
    "二つの地点",
    "観測時刻",
    "観察の提案",
    "普遍的な法則ではない",
    "Fieldlog",
  ])
    expect(text).toContain(term)
  expect(text).not.toContain("PRIVATE_")
}, 90000)

it("navigates authored relationships in the private reader and isolated HTML", async () => {
  const fixture = await evidenceFixture(undefined, visualScenes)
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  })
  try {
    const file = join(root, "lesson.html")
    await writeFile(file, await exportHtml(revision, undefined, "en+ja"))
    for (const mode of ["private", "offline", "static"]) {
      const local = mode === "private"
      const url = local ? `${fixture.origin}${fixture.path}/read` : pathToFileURL(file).href
      const page = await browser.newPage({
        javaScriptEnabled: mode !== "static",
        serviceWorkers: "block",
        offline: true,
        reducedMotion: local ? "no-preference" : "reduce",
      })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.route("**/*", async (route) => {
        if (route.request().url() === url) {
          if (!local) return route.continue()
          const response = await fetch(url, { redirect: "error" })
          return route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          })
        }
        errors.push("unexpected request")
        return route.abort()
      })
      await page.goto(url)
      const edges = page.locator("[data-evidence-edge]")
      expect(await edges.count()).toBe(5)
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 920 })
        for (const id of ["concept", "compare", "cause", "time", "route"]) {
          const edge = page.locator(`#edge-${id}-0`)
          const figure = page.locator(`#scene-${id} + figure`)
          if (mode !== "static") {
            const button = figure.locator("[data-select-state]").last()
            await button.press("Enter")
            expect(await button.getAttribute("aria-pressed")).toBe("true")
            expect(await figure.locator("[data-play]").isDisabled()).toBe(!local)
          }
          await edge.locator("a").last().press("Enter")
          expect(page.url()).toContain(`#note-${id}-0`)
          await page.locator(`#note-${id}-0`).press("Enter")
          expect(page.url()).toContain(`#edge-${id}-0`)
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true)
          await page.locator(`#scene-${id}`).evaluate((el) => el.scrollIntoView())
          await page.screenshot({ path: join(root, `${mode}-${width}-${id}.png`) })
        }
      }
      expect(errors).toEqual([])
      await page.close()
    }
  } finally {
    await browser.close()
    await fixture.close()
  }
}, 120000)
