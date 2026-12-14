import { execFile } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import type { Browser, Page } from "@playwright/test"
import { renderPublicationOutput } from "@reading-studio/server/publication-service"
import { expect } from "vitest"
import { type importBook, inventory } from "../acceptance/ten28-book.ts"

type Download = {
  readonly page: Page
  readonly browser: Browser
  readonly book: Awaited<ReturnType<typeof importBook>>
  readonly root: string
  readonly order: boolean
  readonly id: string
}

export async function downloadPair({ page, browser, book, root, order, id }: Download) {
  const { storage } = book
  const choice = order ? "order" : "compare"
  const file = join(root, `${choice}.pdf`)
  const web = join(root, `${choice}.html`)
  const [generation] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/outputs/${id}`)),
    page.getByRole("button", { name: "Generate approved files" }).click(),
  ])
  expect(generation.status()).toBe(200)
  for (const job of storage.publicationOutputs.outputs(id)) {
    expect(job.state).toBe("queued")
    await renderPublicationOutput(storage, job)
  }
  await page.reload()
  const edition = page.locator(".publication-edition").filter({ hasText: id })
  for (const output of storage.publicationOutputs.outputs(id)) {
    expect(output.state).toBe("released")
    const pending = page.waitForEvent("download")
    await edition.locator(`a[href="/publication-artifacts/${output.id}"]`).click()
    const local = await (await pending).path()
    if (!local) throw new TypeError("Missing synthetic file")
    const bytes = await readFile(local)
    const saved = storage.publicationOutputs.download(output.id)
    expect(bytes.equals(saved ?? Buffer.alloc(0))).toBe(true)
    await writeFile(output.format === "html" ? web : file, bytes)
  }
  const run = promisify(execFile)
  await run("pdftoppm", ["-png", "-scale-to", "1100", file, join(root, choice)])
  const pdf = (await run("pdftotext", ["-layout", file, "-"])).stdout.replace(/\s/gu, "")
  const [lesson, appendix] = pdf.split("Sourcesappendix")
  if (!lesson || !appendix) throw new TypeError("Missing PDF section")
  const reader = await browser.newPage({ offline: true, reducedMotion: "reduce" })
  try {
    await reader.goto(pathToFileURL(web).href)
    const scene = reader.locator('.scene[aria-labelledby="scene-direction-reading"]')
    const links = scene.locator('a[href^="#note-direction-reading-"]')
    expect(await links.count()).toBe(2)
    const relation = order ? "suggested next step" : "compared with"
    const ja = order ? "次の行動の提案" : "比較対象"
    const visible = await scene.innerText()
    for (const phrase of [
      relation,
      ja,
      "Reading aid only. Check the original and its exceptions.",
      "読解の手引きです。原文と例外を確認してください。",
    ]) {
      expect(visible).toContain(phrase)
      expect(lesson).toContain(phrase.replace(/\s/gu, ""))
    }
    for (const [i, chapter] of [0, order ? 1 : 3].entries()) {
      const resource = book.normalization.resources[chapter]
      const quote = inventory[chapter]
      if (resource?.status !== "included" || !quote) throw new TypeError("Missing source")
      const block = resource.blocks[0]
      if (!block || block.text !== quote) throw new TypeError("Fixture source mismatch")
      const locator = `${resource.path}#${block.id}:0-${quote.length}`
      const item = scene.locator("li[data-state]").nth(i)
      for (const [lang, prefix] of [
        ["en", "Original: "],
        ["ja", "原文："],
      ] as const) {
        const expected = prefix + quote
        expect(await item.locator(`p[lang="${lang}"]`).innerText()).toBe(expected)
        expect(lesson).toContain(expected.replace(/\s/gu, ""))
      }
      for (const language of ["en", "ja"]) {
        const label = await links.nth(i).locator(`span[lang="${language}"]`).innerText()
        expect(label.endsWith(` ${i + 1}`)).toBe(true)
        expect(lesson).toContain(label.replace(/\s/gu, ""))
      }
      await links.nth(i).press("Enter")
      const note = reader.locator(`#note-direction-reading-${i}`)
      expect(reader.url()).toContain(`#note-direction-reading-${i}`)
      expect(await note.locator("..").locator("blockquote").innerText()).toBe(quote)
      expect(await note.locator("..").locator(".locator").innerText()).toBe(locator)
      expect(appendix).toContain(locator + quote.replace(/\s/gu, ""))
      await note.press("Enter")
      expect(reader.url()).toContain("#edge-direction-reading-0")
    }
    const excluded = inventory[order ? 3 : 1]
    expect(visible).not.toContain(excluded)
    expect(lesson).not.toContain(excluded.replace(/\s/gu, ""))
    await reader.screenshot({ path: join(root, `reader-${choice}.png`), fullPage: true })
  } finally {
    await reader.close()
  }
}
