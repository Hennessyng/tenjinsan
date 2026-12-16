import { execFile } from "node:child_process"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { chromium } from "@playwright/test"
import type { createProductionApplication } from "@reading-studio/server/production-app"
import { expect } from "vitest"
import type { ManagedWorkflow } from "../../apps/worker/tests/managed-workflow-fixture.ts"
import { runExportWorker } from "./ten43-worker.ts"

export async function downloadGenerated(
  flow: ManagedWorkflow,
  app: ReturnType<typeof createProductionApplication>,
  input?: string | { readonly lessonId?: string; readonly question: { en: string; ja: string } },
) {
  const lessonId = typeof input === "object" ? input.lessonId : input
  const question = typeof input === "object" ? input.question.en : "Review at dusk"
  const { storage, studyId } = flow
  const origin = "http://127.0.0.1:8787"
  const evidence = `/evidence/${studyId}/${lessonId}`
  const publication = `/api/publications/${studyId}`
  const root = await mkdtemp(join(tmpdir(), "ten46-joined-"))
  console.info("Joined captures", root)
  const browser = await chromium.launch({
    chromiumSandbox: true,
    args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
  })
  try {
    const page = await browser.newPage({
      offline: true,
      serviceWorkers: "block",
      acceptDownloads: true,
    })
    page.setDefaultTimeout(6000)
    await page.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      const write =
        request.method() === "POST" &&
        ([
          "/api/library-selection",
          `/api${evidence}`,
          publication,
          `/api/checked-summaries/${flow.normalizationId}/${flow.setupId}`,
          `/api/briefs/${studyId}`,
        ].includes(url.pathname) ||
          url.pathname.startsWith(`${publication}/outputs/`))
      if (!write && request.method() !== "GET") return route.abort()
      const response = await app.request(url.href, {
        headers: { ...(await request.allHeaders()), origin },
        ...(write ? { method: "POST", body: request.postData() ?? "" } : {}),
      })
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      })
    })
    await page.goto(`${origin}/sources`)
    await page.getByLabel("Selected study", { exact: true }).selectOption(studyId)
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/library-selection")),
      page.getByRole("button", { name: "Select study", exact: true }).click(),
    ])
    if (!lessonId) {
      await page.goto(`${origin}/briefs/${studyId}?lang=en`)
      await page.locator('[name="originalEn"]').waitFor()
      const use = page.getByRole("button", { name: "Use checked reading question" })
      expect(await use.count()).toBe(1)
      await use.click()
      await page.getByText("Question copied for review.").waitFor()
      expect(await page.locator('[name="originalEn"]').inputValue()).toContain(question)
      await page.locator('[name="purpose"]').fill("Compare gate decisions")
      if (typeof input === "object") {
        await page.locator('[name="supportEn0"]').fill("What limits the gauge comparison?")
        await page.locator('[name="supportJa0"]').fill("雨量の比較にはどんな限界がありますか？")
      }
      await page.locator('[name="context"]').fill("Synthetic exercise")
      await page.locator('[name="exclusions"]').fill("Forecasts")
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await use.evaluate((el) => el.scrollIntoView({ block: "center" }))
        await page.screenshot({ path: join(root, `brief-${width}.png`) })
      }
      await page.locator('[name="language"]').selectOption("paired")
      await page.locator('form:has([name="originalEn"]) button[type="submit"]').click()
      await page.getByRole("button", { name: "Approve brief" }).waitFor()
      return
    }
    await page.goto(`${origin}${evidence}?lang=en`)
    for (const category of ["Support", "Qualifications", "Translation", "Visual assumptions"])
      await page.getByRole("button", { name: `Acknowledge ${category} uncertainty` }).click()
    await page.getByRole("button", { name: /Confirm privacy review/ }).click()
    await page
      .getByText(/Ready for later publication approval/)
      .first()
      .waitFor()
    await page.goto(`${origin}/publications/${studyId}?lang=en`)
    await page.locator("#export-ui").selectOption("en+ja")
    await page.getByRole("button", { name: "Publish", exact: true }).click()
    await page.getByRole("button", { name: "Generate approved files" }).click()
    const snapshot = storage.publicationOutputs.list(studyId)[0]
    if (!snapshot) throw new TypeError("Missing approved study")
    expect(snapshot.publication.lessonRevisionId).toBe(lessonId)
    const outputs = () => storage.publicationOutputs.outputs(snapshot.publication.id)
    expect(outputs().map((o) => o.state)).toEqual(["queued", "queued"])
    await runExportWorker({ ...flow.options, storage }, () =>
      outputs().every((o) => o.state === "released"),
    )
    await page.reload()
    for (const output of outputs()) {
      const pending = page.waitForEvent("download")
      await page.locator(`a[href="/publication-artifacts/${output.id}"]`).click()
      const download = await pending
      const file = join(root, `reader.${output.format}`)
      await download.saveAs(file)
      const bytes = await readFile(file)
      expect(bytes.equals(storage.publicationOutputs.download(output.id) ?? new Uint8Array())).toBe(
        true,
      )
      if (output.format === "html") {
        expect(bytes.toString()).toContain(question)
        expect(bytes.toString()).toContain("何が変わり")
      } else expect(bytes.subarray(0, 5).toString()).toBe("%PDF-")
      if (typeof input === "object") {
        const text =
          output.format === "html"
            ? bytes.toString()
            : (await promisify(execFile)("pdftotext", [file, "-"])).stdout
        for (const title of [
          input.question.en,
          input.question.ja,
          "What limits the gauge comparison?",
          "雨量の比較にはどんな限界がありますか？",
        ])
          expect(text.replace(/\s/gu, "").includes(title.replace(/\s/gu, ""))).toBe(true)
      }
    }
    await page.screenshot({ path: join(root, "downloads.png") })
  } finally {
    await browser.close()
  }
}
