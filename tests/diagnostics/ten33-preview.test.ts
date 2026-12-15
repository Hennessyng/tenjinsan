import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import { epubEntries, syntheticJpeg, zipFixture } from "@reading-studio/ingestion/test-support"
import { createApp } from "@reading-studio/server/app"
import { expect, it } from "vitest"
import { z } from "zod"
import { productionIntake } from "../../apps/server/src/intake.ts"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import {
  bookFixtureAuthority,
  bookFixtureCapacity,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook } from "../acceptance/ten28-book.ts"
import { chart, checkBars, checkCaptionReturn, checkOccurrences } from "./ten33-caption.ts"
import { inspectJpeg } from "./ten33-jpeg-browser.ts"
import { checkOcrReview, lettering, verifyRecognition } from "./ten33-ocr.ts"

it("recovers uploaded bars locally without treating pixels or a note as verified", async () => {
  const book = await importBook()
  const { storage } = book
  const origin = "http://127.0.0.1:8787"
  const root = join(book.directory, "upload")
  const app = createApp({
    serverHost: "127.0.0.1",
    reviewStorage: storage,
    sources: storage.sources,
    libraryOwnerId: "owner-1",
    studioAssets: loadStudioAssets("apps/studio/dist"),
    bookMapCapacity: bookFixtureCapacity,
    upload: { root, onAccepted: productionIntake(storage, root) },
    security: {
      trustedOrigins: [origin],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 16384,
    },
  })
  try {
    bookFixtureAuthority(book, bookFixtureCapacity)
    const assets = [chart(96), chart(96, 4000), chart(1025)]
    const manifest = assets
      .map((_, i) => `<item id="i${i}" href="${i}.png" media-type="image/png"/>`)
      .join("")
    const images = `<figure><img src="0.png"/><figcaption>Spring <em>rain</em> (mm)</figcaption></figure>
      <img src="1.png"/><img src="2.png"/><img src="3.png"/>
      <figure><figcaption><p>秋の雨量 (mm)</p><p>Station <strong>東</strong> 🌧</p></figcaption><div><span><img src="0.png"/></span></div></figure>
      <figure><img src="0.png"/><img src="0.png"/><figcaption>Shared</figcaption></figure>
      <figure><img src="0.png"/><figcaption>One</figcaption><figcaption>Two</figcaption></figure>
      <img src="0.png"/><figure><img src="chart.jpg"/><figcaption>Winter (mm)</figcaption></figure><img src="letters.png"/>`
    const body = zipFixture([
      ...epubEntries.map(({ name, text }) => ({
        name,
        text: text
          .replace(
            "</manifest>",
            `${manifest}<item id="letters" href="letters.png" media-type="image/png"/><item id="jpeg" href="chart.jpg" media-type="image/jpeg"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest>`,
          )
          .replace("</spine>", '<itemref idref="b"/><itemref idref="c"/></spine>')
          .replace(
            "</body>",
            name === "book/chapter.xhtml"
              ? `<p>Compare spring rainfall.</p>${images}</body>`
              : "</body>",
          ),
      })),
      ...assets.map((bytes, i) => ({ name: `book/${i}.png`, text: "", bytes })),
      { name: "book/chart.jpg", text: "", bytes: syntheticJpeg() },
      { name: "book/letters.png", text: "", bytes: await lettering() },
      ...["b", "c"].map((id) => ({
        name: `book/${id}.xhtml`,
        text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Detour ${id}</p></body></html>`,
      })),
    ])
    const upload = await app.request(`${origin}/api/imports/upload`, {
      method: "POST",
      headers: { origin, "content-type": "application/epub+zip" },
      body,
    })
    expect(upload.status).toBe(202)
    const { normalizationRevisionId: revision } = z
      .object({ normalizationRevisionId: z.string() })
      .parse(await upload.json())
    const post = (url: string, value: unknown) =>
      app.request(url, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(value),
      })
    const path = `${origin}/api/study-setup/${revision}`
    const draft = await post(path, { provider: "chatgpt-subscription", model: "study-model" })
    const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
    const setup = storage.sources.getSetup(setupId)
    if (!setup) throw new TypeError("Missing setup")
    const counts = storage.counts()
    const preview = (order: number, expected = revision) =>
      post(`${path}/${setupId}/recovery`, { action: "preview", order, expected })
    const concurrent = await Promise.all([preview(1), preview(1)])
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 503])
    const response = await preview(1)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toContain("no-store")
    const result = z
      .object({
        png: z.string(),
        digest: z.string(),
        chapter: z.number(),
        excerpt: z.string(),
        accepted: z.literal(false),
        occurrence: z.number(),
        caption: z.object({
          text: z.string(),
          blockId: z.string(),
          start: z.number(),
          end: z.number(),
        }),
      })
      .parse(await response.json())
    expect(result.excerpt).toContain("Compare spring rainfall.")
    checkBars(result.png)
    await checkOccurrences(preview, result)
    const ocr = await verifyRecognition(
      (payload) => post(`${path}/${setupId}/recovery`, payload),
      revision,
    )
    expect((await preview(1, "stale")).status).toBe(409)
    expect(storage.counts()).toEqual(counts)
    const captures = await mkdtemp(join(tmpdir(), "ten33-preview-"))
    console.info("Synthetic previews", captures)
    const browser = await chromium.launch({
      chromiumSandbox: true,
      args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
    })
    try {
      const page = await browser.newPage({ offline: true, serviceWorkers: "block" })
      page.setDefaultTimeout(5000)
      let busyCaption = true
      await page.route("**/*", async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin !== origin) return route.abort()
        const write =
          request.method() === "POST" &&
          (url.pathname.endsWith("/recovery") || url.pathname === "/api/library-selection")
        if (!write && request.method() !== "GET") return route.abort()
        const busy =
          busyCaption &&
          request.postData()?.includes('"action":"caption"') &&
          request.postData()?.includes('"order":10')
        if (busy) busyCaption = false
        const competing = busy || request.postData()?.includes('"order":3') ? preview(1) : null
        const reply = await app.request(url.href, {
          method: request.method(),
          headers: { ...(await request.allHeaders()), origin, "content-type": "application/json" },
          ...(write ? { body: request.postData() ?? "" } : {}),
        })
        await competing
        await route.fulfill({
          status: reply.status,
          headers: Object.fromEntries(reply.headers),
          body: Buffer.from(await reply.arrayBuffer()),
        })
      })
      await page.goto(`${origin}/sources`)
      await page.getByLabel("Selected study", { exact: true }).selectOption(setup.studyId)
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/library-selection")),
        page.getByRole("button", { name: "Select study", exact: true }).click(),
      ])
      const study = `studyId=${setup.studyId}&editionId=${setup.editionId}`
      const review = `${origin}/sources/${revision}/setup/${setupId}?${study}`
      await checkOcrReview(page, review, captures)
      expect(storage.counts()).toEqual(counts)
      for (const lang of ["ja", "en"]) {
        await page.goto(`${review}&lang=${lang}`)
        const panel = page.locator(".recovery-panel")
        await panel.locator("textarea").first().waitFor()
        const open = panel.getByRole("button", {
          name: lang === "ja" ? "画像 1 を確認" : "Inspect image 1",
          exact: true,
        })
        expect(await open.count()).toBe(1)
        await open.press("Enter")
        const figure = panel.locator("figure")
        await figure.waitFor()
        const image = figure.locator("img")
        await image.evaluate(async (el) => {
          if (!(el instanceof HTMLImageElement)) throw new TypeError("Missing preview")
          await el.decode()
          if (el.naturalWidth !== 96 || el.naturalHeight !== 33) throw new TypeError("Wrong image")
        })
        expect(await figure.textContent()).toContain(result.digest)
        expect(await figure.textContent()).toContain(result.caption.text)
        expect(await figure.textContent()).toContain("Compare spring rainfall.")
        expect(await panel.textContent()).toContain(
          lang === "ja" ? "画像が見つかりません" : "Image missing",
        )
        for (const width of [375, 768, 1280]) {
          await page.setViewportSize({ width, height: 900 })
          await image.evaluate((el) => el.scrollIntoView({ block: "center" }))
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width)
          await page.screenshot({ path: join(captures, `${lang}-${width}.png`) })
          await figure.getByRole("link").evaluate((el) => el.scrollIntoView({ block: "center" }))
          await page.screenshot({ path: join(captures, `${lang}-${width}-link.png`) })
        }
        await figure.getByRole("link").click()
        await page.getByText("Compare spring rainfall.", { exact: false }).first().waitFor()
        expect(new URL(page.url()).searchParams.get("chapter")).toBe(String(result.chapter))
        await checkCaptionReturn(page, result.caption, { lang, captures })
      }
      await page.goto(`${review}&lang=en`)
      await inspectJpeg(page, captures)
      await page.goto(`${review}&lang=en`)
      const panel = page.locator(".recovery-panel")
      await panel.getByRole("button", { name: "Inspect image 3" }).click()
      await panel.getByText(/Try again shortly/u).waitFor()
      await panel.getByRole("button", { name: "Inspect image 2" }).click()
      await panel.getByText(/Preview unavailable/u).waitFor()
      await panel.locator("textarea").first().fill("Unclear units — local only")
      await panel.getByRole("button", { name: "Save local note" }).first().click()
      await page.getByText("Paused for recovery").waitFor()
      expect((await preview(1)).status).toBe(409)
      expect((await ocr()).status).toBe(409)
      expect(
        (
          await post(`${path}/${setupId}/recovery`, {
            action: "caption",
            order: 1,
            expected: revision,
          })
        ).status,
      ).toBe(409)
      expect((await post(`${path}/${setupId}`, { decision: "send" })).status).toBe(409)
      expect(storage.counts()).toMatchObject({
        grants: counts.grants,
        attempts: counts.attempts,
        jobs: counts.jobs,
      })
    } finally {
      await browser.close()
    }
  } finally {
    await book.close()
  }
}, 60000)
