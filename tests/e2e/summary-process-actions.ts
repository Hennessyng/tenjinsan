import { expect, type Page } from "@playwright/test"
import { BookEdition, NormalizationRevision } from "@reading-studio/contracts"
import { z } from "zod"
import { summaryEpub, summaryTxt } from "./summary-process-documents.ts"
import type { summaryProcessFixture } from "./summary-process-fixture.ts"

export const SavedProcessSummary = z.object({
  setupId: z.string(),
  edition: BookEdition,
  normalization: NormalizationRevision,
  setup: z.object({ studyId: z.string() }),
  job: z.object({ state: z.string() }).nullable(),
  output: z.unknown(),
  attempts: z.number(),
  usageReported: z.boolean(),
  failure: z.string().nullable(),
})
export type ProcessFixture = Awaited<ReturnType<typeof summaryProcessFixture>>

export async function importProcessBook(
  page: Page,
  fixture: ProcessFixture,
  input: { readonly format: "epub" | "txt"; readonly body?: Buffer },
) {
  const { format, body } = input
  await page.goto(`${fixture.origin}/imports?lang=en`)
  await page.locator("#epub-file").setInputFiles({
    name: `garden.${format}`,
    mimeType: format === "epub" ? "application/epub+zip" : "text/plain",
    buffer: body ?? (format === "epub" ? summaryEpub : summaryTxt),
  })
  const accepted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/imports/upload" &&
      response.request().method() === "POST",
  )
  await page.getByRole("button", { name: "Import document", exact: true }).click()
  const response = await accepted
  const received: unknown = await response.json()
  return { response, body: received }
}

export async function reviewProcessSummary(page: Page, revision: string) {
  await page.getByRole("link", { name: "Read this book", exact: true }).click()
  await expect.poll(() => new URL(page.url()).pathname).toBe(`/sources/${revision}`)
  await expect(page.locator("#chapter-title")).toBeVisible()
  await page.getByRole("link", { name: "Book summaries", exact: true }).click()
  await expect(page.getByRole("button", { name: "New summary review", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "New summary review", exact: true }).click()
  await page
    .getByRole("combobox", { name: "Summary model", exact: true })
    .selectOption("study-model")
  const reviewResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/summaries/${revision}` &&
      response.request().method() === "POST",
  )
  await page.getByRole("button", { name: "Review summary request", exact: true }).click()
  const response = await reviewResponse
  const reviewed: unknown = await response.json()
  if (response.status() !== 201) return { response, body: reviewed }
  await expect(page.getByRole("button", { name: "Send for summary", exact: true })).toBeVisible()
  await expect(page.getByText("summary-process@example.test", { exact: true })).toBeVisible()
  await expect(page.getByText("summary-process-account", { exact: true })).toBeVisible()
  await expect(page.getByText("summary-process-workspace", { exact: true })).toBeVisible()
  await expect(page.getByText("study-model", { exact: true })).toBeVisible()
  await expect(page.locator("#summary-scope").locator("..")).toContainText(revision)
  await page.getByText("Inspect all reviewed extracted text", { exact: true }).click()
  await expect(
    page.getByText(
      "Volunteers recorded watering in a weekly log for four weeks. The log helped them notice dry beds and coordinate visits.",
      { exact: false },
    ),
  ).toBeVisible()
  await expect(page.getByRole("checkbox", { name: /Accept application limits/ })).not.toBeChecked()
  await expect(page.getByRole("button", { name: "Send for summary" })).toBeDisabled()
  return { response, body: reviewed }
}

export function expectProcessSourceCoverage(
  wire: Awaited<ReturnType<ProcessFixture["requests"]>>,
  saved: readonly z.infer<typeof SavedProcessSummary>[],
) {
  expect(wire).toHaveLength(saved.length)
  wire.forEach((request, index) => {
    const document = saved[index]
    if (!document) throw new TypeError("Missing saved synthetic source")
    const line = request.input
      .map((item) => item.text)
      .join("")
      .split("\n")
      .findLast((item) => item.startsWith("[{"))
    const blocks = z
      .array(z.object({ blockId: z.string(), text: z.string() }))
      .parse(JSON.parse(line ?? "null"))
    expect(blocks).toEqual(
      document.normalization.resources.flatMap((resource) =>
        resource.status === "included"
          ? resource.blocks.map((block) => ({ blockId: block.id, text: block.text }))
          : [],
      ),
    )
  })
}

export async function sendProcessSummary(
  page: Page,
  fixture: ProcessFixture,
  setup: {
    readonly setupId: string
    readonly sent?: () => void
    readonly normalization: { readonly id: string; readonly coverage: "complete" | "partial" }
  },
) {
  const omissions = page.getByRole("checkbox", { name: /reviewed the extraction omissions/ })
  await page.getByRole("checkbox", { name: /Accept application limits/ }).check()
  if (setup.normalization.coverage === "partial") {
    await expect(omissions).not.toBeChecked()
    await omissions.check()
  }
  const endpoint = `/api/summaries/${setup.normalization.id}/${setup.setupId}`
  const sent = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === endpoint && response.request().method() === "POST",
  )
  await page.getByRole("button", { name: "Send for summary" }).click()
  expect((await sent).status()).toBe(202)
  setup.sent?.()
  await expect
    .poll(
      async () =>
        SavedProcessSummary.parse(
          await (await page.request.get(`${fixture.origin}${endpoint}`)).json(),
        ).job?.state,
      { timeout: 20000 },
    )
    .toMatch(/^(completed|failed)$/)
  await page.getByRole("button", { name: "Refresh saved status" }).click()
  return SavedProcessSummary.parse(
    await (await page.request.get(`${fixture.origin}${endpoint}`)).json(),
  )
}
