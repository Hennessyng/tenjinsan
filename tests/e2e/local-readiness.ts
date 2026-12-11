import { resolve } from "node:path"
import { type Browser, expect, type Page, test } from "@playwright/test"
import { LocalLauncher, makeLocalFixture, removeLocalFixture } from "../deployment/local-fixture.ts"
import { refusalEnvironment, refusalWire } from "../deployment/production-refusal-fixture.ts"
import { anonymousLocal, fenceLocalFixture } from "./anonymous-local.ts"
import { syntheticEpub } from "./synthetic-epub.ts"

const evidence = resolve(import.meta.dirname, "../../.omo/evidence/reading-studio/task-32")

export async function runLocalReadiness(page: Page, browser: Browser) {
  page.setDefaultTimeout(15_000)
  const fixture = await makeLocalFixture(false)
  const wire = await refusalWire()
  const fenced = await refusalEnvironment(fixture, wire.baseURL)
  const launcher = new LocalLauncher(fenced.environment)
  let local: { readonly origin: string; close: () => Promise<void> } | undefined
  try {
    const ready = await launcher.ready()
    local = fenceLocalFixture({
      origin: ready.apiUrl,
      close: async () => {
        launcher.forceStop()
        await launcher.waitForExit()
      },
    })
    await anonymousLocal(page, local)
    const health = await page.request.get(`${ready.apiUrl}/health`)
    expect(await health.json()).toEqual({ status: "ok" })
    const retired = await page.request.get(`${ready.apiUrl}/login`, { maxRedirects: 0 })
    expect(retired.status()).toBe(303)
    expect(retired.headers()["location"]).toBe("/")
    expect(retired.headers()["set-cookie"]).toBeUndefined()
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await anonymousLocal(page, local)
      await expect(page.locator("main#library")).toBeVisible()
      await expect(page.getByRole("button", { name: "Log in", exact: true })).toHaveCount(0)
      await page.screenshot({
        path: resolve(evidence, `local-anonymous-${width}.png`),
        fullPage: true,
      })
    }
    await expect(page.locator("main#library")).toBeVisible()
    const route = page.getByRole("navigation", { name: "Reading route", exact: true })
    await expect(route.getByRole("button")).toHaveCount(9)
    await page.getByRole("button", { name: "日本語", exact: true }).click()
    await expect(
      page.getByRole("navigation", { name: "読書ルート", exact: true }).getByRole("button"),
    ).toHaveCount(9)
    await page.getByRole("button", { name: "English", exact: true }).click()
    await expect(page.locator('script[type="module"][src^="/assets/"]')).toHaveCount(1)
    expect(
      (
        await page.request.post(`${ready.apiUrl}/briefs/missing`, {
          headers: { origin: ready.apiUrl },
          form: { action: "approve", revisionId: "forged" },
        })
      ).status(),
    ).toBe(405)
    const skip = page.getByRole("link", { name: /Skip to the reading route/ })
    for (let count = 0; count < 80; count++) {
      await page.keyboard.press("Tab")
      if (await skip.evaluate((node) => node === document.activeElement)) break
    }
    await expect(skip).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.locator("main#library")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(page.locator("main :focus")).toHaveCount(1)
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${ready.apiUrl}/`)
      await expect(page.locator("main#library")).toBeVisible()
      await expect(route.getByRole("button")).toHaveCount(9)
      await route.getByRole("button", { name: /Import & read/ }).click()
      await expect(page.getByRole("heading", { name: "Import a book" })).toBeVisible()
      await page.screenshot({
        path: resolve(evidence, `f1-b4-local-owner-${width}.png`),
        fullPage: true,
      })
      await page.goto(`${ready.apiUrl}/sources`)
      await expect(page.locator("main")).toBeVisible()
      await expect(page.getByRole("heading", { name: "Your sources" })).toBeVisible()
      await page.reload()
      await expect(page.getByRole("heading", { name: "Your sources" })).toBeVisible()
    }
    await page.goto(`${ready.apiUrl}/imports`)
    await page.getByLabel("Choose EPUB, DOCX, TXT or PDF").setInputFiles({
      name: "synthetic.epub",
      mimeType: "application/epub+zip",
      buffer: await syntheticEpub(),
    })
    await page.getByRole("button", { name: "Import document", exact: true }).click()
    await expect(page.getByRole("status")).toContainText("Import accepted")
    await page.getByRole("link", { name: "View your sources" }).click()
    await page.getByRole("link", { name: "Imported EPUB", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Imported EPUB", exact: true })).toBeVisible()
    await page.getByRole("link", { name: "Set up a study" }).click()
    await expect(page.getByRole("heading", { name: "Set up a study" })).toBeVisible()
    const noScript = await browser.newContext({ javaScriptEnabled: false })
    try {
      expect((await noScript.request.get(`${ready.apiUrl}/sources`)).status()).toBe(200)
      const fallback = await noScript.newPage()
      await anonymousLocal(fallback, local)
      const heading = fallback.getByRole("heading", {
        name: "Reading studio needs JavaScript for authoring",
      })
      await expect(heading).toBeVisible()
      expect((await heading.boundingBox())?.y).toBeGreaterThanOrEqual(24)
      await expect(fallback.locator("#root").getByRole("status")).toHaveText(
        "Loading reading studio",
      )
      await expect(
        fallback.locator("#root form, #root button, #root input, main#library"),
      ).toHaveCount(0)
      await fallback.screenshot({
        path: resolve(evidence, "f1-b4-local-noscript.png"),
        fullPage: true,
      })
    } finally {
      await noScript.close()
    }
    await launcher.stop(ready.launcherPid)
    expect(launcher.output).toContain('"event":"local-stopped"')
  } finally {
    await test.info().attach("local-launcher", { body: launcher.output, contentType: "text/plain" })
    try {
      if (local) await local.close()
      else {
        launcher.forceStop()
        await launcher.waitForExit()
      }
      expect(wire.requests).toEqual([])
      expect(await fenced.activity()).toEqual([])
    } finally {
      await wire.close()
      await removeLocalFixture(fixture)
    }
  }
}
