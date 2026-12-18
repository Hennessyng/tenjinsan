import { join } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import {
  docxFixture,
  epubEntries,
  pdfFixture,
  zipFixture,
} from "@reading-studio/ingestion/test-support"
import { uploadHarness } from "@reading-studio/server/upload-fixture"

const txt = { name: "sample.txt", mimeType: "text/plain", buffer: Buffer.from("本文 𠮷 <script>") }
const samples = [
  {
    name: "sample.epub",
    mimeType: "application/epub+zip",
    buffer: zipFixture(epubEntries),
    target: "Archive safety fixture.",
  },
  {
    name: "sample.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: docxFixture(),
    target: "Header text",
    omission: /word\/unsupported.xml.*unsupported-part/u,
  },
  { ...txt, target: "本文 𠮷 <script>" },
  {
    name: "sample.pdf",
    mimeType: "application/pdf",
    buffer: pdfFixture(["First", "", "Final"]),
    target: "Final",
    omission: /pdf\/page-2.*no-selectable-text/u,
  },
]

async function capture(page: Page, state: string) {
  const root = process.env["TEN32_EVIDENCE_DIR"]
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true)
    if (state.endsWith("-passage")) await expect(page.locator("article :focus")).toBeInViewport()
    if (state === "unavailable") await expect(page.locator(".workspace-error h1")).toBeInViewport()
    if (root) await page.screenshot({ path: join(root, `${state}-${width}.png`) })
  }
}

async function upload(page: Page, origin: string, file: typeof txt) {
  await page.goto(`${origin}/imports?lang=en`)
  await page.locator("#epub-file").setInputFiles(file)
  await page.getByRole("button", { name: "Import document", exact: true }).click()
}

for (const sample of samples) {
  test(`reads ${sample.name} and returns without starting a summary`, async ({ page }) => {
    const harness = await uploadHarness({ studioAssets: true })
    const writes: string[] = []
    page.on("request", (request) => {
      const url = new URL(request.url())
      if (url.origin !== harness.origin || request.method() !== "GET") writes.push(url.pathname)
    })
    try {
      await upload(page, harness.origin, sample)
      await page.getByRole("link", { name: "Read this book", exact: true }).click()
      await expect(page.locator("#chapter-title")).toBeVisible()
      const overview = page.getByRole("navigation", { name: "Source overview" })
      await expect(overview).toBeVisible()
      if (sample.omission) await expect(overview).toContainText(sample.omission)
      const link = overview.getByRole("link").filter({ hasText: sample.target })
      await link.focus()
      await capture(page, `${sample.name}-overview`)
      await link.press("Enter")
      const target = page.locator("article :focus")
      await expect(target).toContainText(sample.target)
      const url = new URL(page.url())
      expect(url.hash.slice(1)).toBe(await target.getAttribute("id"))
      await capture(page, `${sample.name}-passage`)
      await page.getByRole("link", { name: "Return to overview" }).click()
      await expect(overview).toBeFocused()
      await capture(page, `${sample.name}-return`)
      url.hash = ""
      await page.goto(url.href)
      await expect(page.getByText("Missing reference", { exact: true })).toBeVisible()
      await expect(page.locator("article")).toHaveCount(0)
      expect(writes.filter((path) => path !== "/api/library-selection")).toEqual([
        "/api/imports/upload",
      ])
      expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    } finally {
      await harness.close()
    }
  })
}

test("rejects stale hashes on the open reader instead of focusing a title", async ({ page }) => {
  const harness = await uploadHarness({ studioAssets: true })
  try {
    await upload(page, harness.origin, txt)
    await page.getByRole("link", { name: "Read this book", exact: true }).click()
    await expect(page.locator("article")).toContainText("本文")
    await page.evaluate(() => {
      window.location.hash = "stale-block"
    })
    await expect(page.getByText("Missing reference", { exact: true })).toBeVisible()
    await expect(page.locator("article")).toHaveCount(0)
    await capture(page, "unavailable")
    expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  } finally {
    await harness.close()
  }
})

for (const invalid of [Buffer.from([255]), Buffer.from("   ")]) {
  test(`refuses invalid or empty text (${invalid.length} bytes)`, async ({ page }) => {
    const harness = await uploadHarness({ studioAssets: true })
    try {
      await upload(page, harness.origin, { ...txt, buffer: invalid })
      await expect(page.getByRole("alert")).toBeVisible()
      await expect(page.getByRole("link", { name: "Read this book" })).toHaveCount(0)
      await capture(page, `rejected-${invalid.length}`)
      expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    } finally {
      await harness.close()
    }
  })
}
