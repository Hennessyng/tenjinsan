import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { PreparationReview, SourcePreparationFailure } from "@reading-studio/contracts"
import { DEFAULT_ARCHIVE_LIMITS } from "@reading-studio/ingestion/archive"
import { docxEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { z } from "zod"
import { anonymousLocal, proxyAnonymousApi } from "./anonymous-local.ts"
import { managedUploadFixture } from "./managed-upload-fixture.ts"

type Harness = Awaited<ReturnType<typeof managedUploadFixture>>
let certified: Harness
let unknown: Harness
let evidence: string
test.beforeAll(async () => {
  certified = await managedUploadFixture({
    syntheticCapacity: true,
    limits: DEFAULT_ARCHIVE_LIMITS,
  })
  unknown = await managedUploadFixture({ syntheticCapacity: false, limits: DEFAULT_ARCHIVE_LIMITS })
})
test.beforeEach(async () => {
  evidence = process.env["TEN18_EVIDENCE_DIR"] ?? test.info().outputPath("TEN-18")
  await mkdir(evidence, { recursive: true })
})
test.afterAll(async () => {
  await certified?.close()
  await unknown?.close()
})

async function review(
  page: Page,
  harness: Harness,
  input: {
    readonly name: string
    readonly mimeType: string
    readonly buffer: Buffer<ArrayBuffer>
  },
) {
  await proxyAnonymousApi(page, harness)
  await anonymousLocal(page, harness, "http://127.0.0.1:4173/imports")
  await page.getByLabel(/Choose EPUB/).setInputFiles(input)
  await page.getByRole("button", { name: "Import document", exact: true }).click()
  await page.getByRole("link", { name: "Read this book", exact: true }).click()
  await page.getByRole("link", { name: "Set up a study", exact: true }).click()
  await page
    .getByRole("combobox", { name: "Provider and model", exact: true })
    .selectOption("chatgpt-subscription/study-model")
  await page.getByRole("button", { name: "Review transmission", exact: true }).click()
  await expect(
    page.getByRole("heading", { name: "Review transmission", exact: true }),
  ).toBeVisible()
  const setupId = new URL(page.url()).pathname.split("/").at(-1)
  const setup = harness.sourceStorage.sources.getSetup(setupId)
  if (!setup) throw new TypeError("Missing reviewed synthetic setup")
  return setup
}

async function expectUnknownRefusal(page: Page, setup: Awaited<ReturnType<typeof review>>) {
  const before = unknown.sourceStorage.counts()
  const normalization = unknown.sourceStorage.sources.getNormalization(
    setup.analysis.normalizationRevisionId,
  )
  if (!normalization) throw new TypeError("Missing normalized source")
  const expected = normalization.resources.flatMap((resource) =>
    resource.status === "included"
      ? resource.blocks
          .filter((block) => block.text.length > 0)
          .map((block) => ({
            resourcePath: resource.path,
            blockId: block.id,
            start: 0,
            end: block.text.length,
          }))
      : [],
  )
  const plan = page.getByRole("region", { name: "Whole-book preparation", exact: true })
  await expect(plan.getByRole("status")).toContainText("capacity-unknown")
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
  await expect(plan.locator("li")).toHaveCount(expected.length)
  for (const range of expected)
    await expect(plan.locator("li").filter({ hasText: range.blockId })).toContainText(
      `UTF-16 [${range.start}, ${range.end})`,
    )
  const reply = await page.request.post(
    `${unknown.origin}/api/study-setup/${setup.analysis.normalizationRevisionId}/${setup.id}`,
    {
      headers: { origin: unknown.origin },
      data: { decision: "send" },
    },
  )
  expect(reply.status()).toBe(422)
  const failure = SourcePreparationFailure.parse(await reply.json())
  expect(failure.coverage).toMatchObject({ reason: "capacity-unknown", transmission: "not-sent" })
  expect(
    failure.coverage.unsentRanges.map(({ resourcePath, blockId, start, end }) => ({
      resourcePath,
      blockId,
      start,
      end,
    })),
  ).toEqual(expected)
  expect(unknown.sourceStorage.counts()).toEqual(before)
  expect(before).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  await writeFile(
    test.info().outputPath("capacity-refusal.json"),
    JSON.stringify(
      {
        testOnly: true,
        failure,
        expectedUnsentRanges: expected,
        countsBefore: before,
        countsAfter: unknown.sourceStorage.counts(),
      },
      null,
      2,
    ),
  )
  return plan
}

test("blank DOCX paragraphs reach queued analysis with a test-only managed certificate", async ({
  page,
}) => {
  // Given
  const bytes = zipFixture(
    docxEntries.map((entry) =>
      entry.name === "word/document.xml"
        ? { ...entry, text: entry.text.replace("</w:p>", "</w:p><w:p/>") }
        : entry,
    ),
  )
  const setup = await review(page, certified, {
    name: "blank-paragraph.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: bytes,
  })
  const before = await page.request.get(
    `${certified.origin}/api/study-setup/${setup.analysis.normalizationRevisionId}/${setup.id}`,
  )
  const { preparation } = z.object({ preparation: PreparationReview }).parse(await before.json())
  expect(preparation.state).toBe("ready")
  expect(preparation.partCount).toBeGreaterThan(0)
  // When
  await page.getByRole("button", { name: "Send", exact: true }).click()
  // Then
  await expect(
    page.getByRole("heading", { name: "Transmission approved", exact: true }),
  ).toBeVisible()
  expect(certified.sourceStorage.counts()).toMatchObject({
    grants: 1,
    jobs: preparation.partCount,
    attempts: 0,
  })
  expect(
    certified.sourceStorage.execution
      .listSetupJobs(setup.id)
      .every((job) => job.state === "queued" && job.provider === "chatgpt-subscription"),
  ).toBe(true)
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.screenshot({
      path: join(evidence, `repair-blank-docx-approved-${width}.png`),
      fullPage: true,
    })
  }
})

test("Japanese TXT with unknown capacity shows every unsent range before any grant", async ({
  page,
}) => {
  const setup = await review(page, unknown, {
    name: "japanese-limit.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("あ".repeat(12_000)),
  })
  const plan = await expectUnknownRefusal(page, setup)
  await expect(plan.locator("li")).toHaveCount(1)
  await expect(plan.locator("li")).toContainText("UTF-16 [0, 12000)")
})

test("an oversized TXT retains all unsent ranges across refusal, retry and reload", async ({
  page,
}) => {
  test.setTimeout(90_000)
  const text = "x".repeat(128 * 12_000 + 1)
  const setup = await review(page, unknown, {
    name: "over-window.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(text),
  })
  const plan = await expectUnknownRefusal(page, setup)
  await expect(plan.locator("li")).toHaveCount(Math.ceil(text.length / 100_000))
  await expect(plan.locator("li").first()).toContainText("UTF-16 [0, 100000)")
  await expect(plan.locator("li").last()).toContainText(`UTF-16 [0, ${text.length % 100_000})`)
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await plan
      .getByRole("heading", { name: "Whole-book preparation", exact: true })
      .scrollIntoViewIfNeeded()
    expect(await plan.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.screenshot({
      path: join(evidence, `repair-limit-head-${width}.png`),
      fullPage: true,
    })
    await plan.locator("li").last().scrollIntoViewIfNeeded()
    await page.screenshot({
      path: join(evidence, `repair-limit-tail-${width}.png`),
      fullPage: true,
    })
  }
  await expectUnknownRefusal(page, setup)
  await page.reload()
  await expect(
    page.getByRole("heading", { name: "Review transmission", exact: true }),
  ).toBeVisible()
  await expectUnknownRefusal(page, setup)
})

test("ordinary DOCX without a certificate refuses capacity before consent", async ({ page }) => {
  const setup = await review(page, unknown, {
    name: "unknown.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: zipFixture(docxEntries),
  })
  await expectUnknownRefusal(page, setup)
})
