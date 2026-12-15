import { execFile } from "node:child_process"
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { chromium } from "@playwright/test"
import { exportHtml } from "@reading-studio/export/html"
import { exportPdf } from "@reading-studio/export/pdf"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect, it } from "vitest"
import { z } from "zod"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import { bookFixtureTurns } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook, inventory, RulesAdapter } from "../acceptance/ten28-book.ts"
import { exerciseNormalV4 } from "../acceptance/ten29/normal-v4-fixture.ts"
import { authoredLesson } from "../acceptance/ten43-lesson.ts"
import { downloadPair } from "./ten43-downloads.ts"
import { runExportWorker } from "./ten43-worker.ts"

const origin = "http://127.0.0.1:8787"
async function handoff(release: boolean) {
  const root = await mkdtemp(join(tmpdir(), "ten43-"))
  console.info("Direction captures", root)
  const book = await importBook()
  const { storage } = book
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  })
  try {
    const result = await exerciseNormalV4(book, new RulesAdapter())
    if (result.kind !== "processed") throw new TypeError("Missing synthetic run")
    const lesson = authoredLesson(storage, result)
    const turns = bookFixtureTurns(book)
    const counts = storage.counts()
    const app = createProductionApplication({
      storage,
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
    const page = await browser.newPage({ offline: true, serviceWorkers: "block" })
    page.setDefaultTimeout(5000)
    const evidence = `/evidence/${lesson.studyId}/${lesson.id}`
    const directions = `/api/checked-summaries/${book.normalization.id}/${result.setup.id}`
    const publication = `/api/publications/${lesson.studyId}`
    const post = (path: string, value: unknown) =>
      app.request(origin + path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(value),
      })
    await page.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      const local =
        request.method() === "POST" &&
        ([
          "/api/library-selection",
          `/api${evidence}`,
          publication,
          `/api/discovery/${result.setup.id}`,
        ].includes(url.pathname) ||
          url.pathname.startsWith(`${publication}/outputs/`))
      if (request.method() !== "GET" && !local) return route.abort()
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
    await page.goto(`${origin}/sources`)
    await page.getByLabel("Selected study", { exact: true }).selectOption(lesson.studyId)
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/library-selection")),
      page.getByRole("button", { name: "Select study", exact: true }).click(),
    ])
    const state = z.object({ binding: z.string() })
    const opened = state.parse(await (await post(directions, { kind: "open" })).json())
    const custom = { kind: "custom", binding: opened.binding, text: "private-answer-canary" }
    let { binding } = state.parse(await (await post(directions, custom)).json())
    await page.goto(origin + evidence)
    await page.locator(".review-stamp").waitFor()
    expect(await page.locator(".direction-proposal button").count()).toBe(0)
    if (release) {
      const panel = page.locator(".book-discovery")
      await panel.locator("summary").press("Enter")
      await panel.getByRole("searchbox").fill("coastal")
      await panel.getByRole("searchbox").press("Enter")
      await panel.locator("li").filter({ hasText: inventory[1] }).getByRole("button").click()
      const related = panel.locator("li").filter({ hasText: inventory[3] })
      await related.locator("a").press("Enter")
      expect(await page.locator("mark").textContent()).toBe(inventory[3])
      await page.goBack()
      await panel.locator("li").first().waitFor()
      expect(storage.reviews.current(lesson.id)?.directionBinding).toBeUndefined()
    }
    const snapshots = []
    const refuseRender = async (id: string) => {
      const queued = storage.publicationOutputs.outputs(id)
      const expected = release ? "released" : "queued"
      expect(queued.map((output) => output.state)).toEqual([expected, expected])
      const denied = await post(`${publication}/outputs/${id}`, {})
      expect(denied.status).toBe(409)
      expect(await denied.json()).toEqual({ error: "Stale approval" })
      expect(storage.publicationOutputs.outputs(id)).toEqual(queued)
      for (const output of queued) {
        const download = await app.request(`${origin}/publication-artifacts/${output.id}`)
        expect(download.status).toBe(release ? 200 : 409)
        expect(download.headers.has("content-disposition")).toBe(release)
        if (release) {
          expect(download.headers.get("x-publication-state")).toBe("stale")
          const saved = storage.publicationOutputs.download(output.id)
          const bytes = Buffer.from(await download.arrayBuffer())
          expect(bytes.equals(saved ?? Buffer.alloc(0))).toBe(true)
        }
      }
    }
    for (const choice of ["order", "compare"]) {
      const order = choice === "order"
      const saved = await post(directions, { kind: "save", binding, choice })
      binding = state.parse(await saved.json()).binding
      const prior = storage.publicationOutputs.list(lesson.studyId)[0]
      if (prior) {
        expect(storage.publicationOutputs.current(prior)).toBe(false)
        await refuseRender(prior.publication.id)
      }
      const previous = storage.reviews.current(lesson.id)
      const publish = (expectedId: string) => post(publication, { action: "publish", expectedId })
      if (!previous) throw new TypeError("Missing draft")
      expect((await publish(previous.id)).status).toBe(409)
      await page.goto(`${origin}${evidence}?lang=${order ? "en" : "ja"}`)
      const panel = page.locator(".direction-proposal")
      const button = panel.getByRole("button")
      await button.waitFor()
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await panel.evaluate((el) => el.scrollIntoView({ block: "center" }))
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await page.screenshot({ path: join(root, `${choice}-${width}.png`) })
        await button.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `action-${choice}-${width}.png`) })
      }
      const [reply] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST"),
        button.press("Enter"),
      ])
      expect(reply.status()).toBe(200)
      const proposed = storage.reviews.current(lesson.id)
      if (!proposed) throw new TypeError("Missing proposal")
      expect(proposed.directionBinding).toBe(binding)
      expect(proposed.privacyReviewed).toBe(false)
      expect(proposed.semantic.every((s) => s.status === "unresolved")).toBe(true)
      expect((await publish(proposed.id)).status).toBe(409)
      await page.goto(`${origin}${evidence}?lang=en`)
      for (const category of ["Support", "Qualifications", "Translation", "Visual assumptions"])
        await page.getByRole("button", { name: `Acknowledge ${category} uncertainty` }).click()
      await page.getByRole("button", { name: /Confirm privacy review/ }).click()
      await page
        .getByText(/Ready for later publication approval/)
        .first()
        .waitFor()
      const reviewed = storage.reviews.current(lesson.id)
      if (!reviewed) throw new TypeError("Missing reviewed draft")
      if (release) {
        await page.goto(`${origin}/publications/${lesson.studyId}?lang=en`)
        await page.locator("#export-ui").selectOption("en+ja")
        await page.getByRole("button", { name: "Publish", exact: true }).click()
        await page.getByRole("button", { name: "Generate approved files" }).waitFor()
      } else expect((await publish(reviewed.id)).status).toBe(200)
      const snapshot = storage.publicationOutputs.list(lesson.studyId)[0]
      if (!snapshot) throw new TypeError("Missing approved snapshot")
      expect(storage.publicationOutputs.current(snapshot)).toBe(true)
      snapshots.push(snapshot)
      for (const kind of ["review", "decline", "revoke"]) {
        const preview = { kind: "review", selected: [choice], affirmative: true, binding }
        const reply = await post(directions, kind === "review" ? preview : { kind, binding })
        expect(reply.status).toBe(200)
        binding = state.parse(await reply.json()).binding
        expect(binding).not.toBe(preview.binding)
        expect((await post(directions, preview)).status).toBe(409)
        expect(storage.publicationOutputs.current(snapshot)).toBe(true)
        expect((await publish(reviewed.id)).status).toBe(200)
        expect(storage.publicationOutputs.list(lesson.studyId)).toHaveLength(snapshots.length)
      }
      const file = join(root, `${choice}.pdf`)
      const web = join(root, `${choice}.html`)
      if (release) {
        expect(snapshot.exportUi).toBe("en+ja")
        expect(snapshot.publication.projectionHash).toBe(reviewed.projectionHash)
        await downloadPair({ page, browser, book, root, order, id: snapshot.publication.id })
      } else {
        await writeFile(web, await exportHtml(snapshot.publication, undefined, "en+ja"))
        await writeFile(file, await exportPdf(snapshot.publication, { ui: "en+ja" }))
      }
      const html = await readFile(web, "utf8")
      const pdf = await promisify(execFile)("pdftotext", [file, "-"])
      if (!order) {
        expect(html.match(/data-evidence-edge="contrasts"/gu)).toHaveLength(1)
        expect(html.match(/href="#note-direction-reading-/gu)).toHaveLength(2)
        expect(pdf.stdout.replace(/\s/gu, "").match(/comparedwith/gu)).toHaveLength(1)
      }
      for (const text of [html, pdf.stdout]) {
        const compact = text.replace(/\s/gu, "")
        expect(compact.includes(order ? "Part2" : "Part4")).toBe(true)
        expect(compact.includes(order ? "第2部" : "第4部")).toBe(true)
        expect(compact.includes("Readinsourceorder")).toBe(order)
        expect(compact.includes("Comparetwopassages")).toBe(!order)
        expect(compact.includes(order ? "原文の順に読む" : "二つの箇所を比べる")).toBe(true)
        expect(compact.includes(inventory[order ? 1 : 3].replace(/\s/gu, ""))).toBe(true)
        expect(compact.includes("private-answer-canary")).toBe(false)
        expect(compact.includes("Privatefixturecontext")).toBe(false)
      }
    }
    const latest = snapshots.at(-1)
    if (!latest) throw new TypeError("Missing comparison snapshot")
    const cleared = state.parse(await (await post(directions, { ...custom, binding })).json())
    await refuseRender(latest.publication.id)
    const repeat = { kind: "save", binding: cleared.binding, choice: "compare" }
    const again = state.parse(await (await post(directions, repeat)).json())
    expect(again.binding).not.toBe(binding)
    const ids = snapshots.map((s) => s.publication.id)
    const history = () => ids.flatMap((id) => storage.publicationOutputs.outputs(id))
    const before = history()
    await runExportWorker(book)
    expect(history()).toEqual(before)
    await refuseRender(latest.publication.id)
    const stale = { action: "publish", expectedId: latest.evidence.draft.id }
    expect((await post(publication, stale)).status).toBe(409)
    expect(storage.publicationOutputs.list(lesson.studyId)).toEqual(snapshots.reverse())
    expect(bookFixtureTurns(book)).toEqual(turns)
    expect(storage.counts()).toMatchObject({ grants: counts.grants, attempts: counts.attempts })
  } finally {
    await browser.close()
    await book.close()
  }
}

it.each([false, true])("keeps reviewed revisions separate, downloads=%s", handoff, 120000)
