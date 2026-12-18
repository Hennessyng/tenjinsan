import { ArchiveError } from "./archive-policy.ts"
import type { ExtractedDocument } from "./document-model.ts"
import { DOCUMENT_LIMITS } from "./document-policy.ts"
import { NormalizationError } from "./normalize-xml.ts"
import { PdfResult, pageDigest } from "./pdf/result.ts"
import { runPdfProcess } from "./pdf-subprocess.ts"

export async function normalizePdf(bytes: Buffer): Promise<ExtractedDocument> {
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-")))
    throw new NormalizationError("invalid-pdf")
  const output = await runPdfProcess(bytes, new URL("./pdf-process.mjs", import.meta.url), {
    ...DOCUMENT_LIMITS.pdf,
    inventory: true,
  })
  const result = PdfResult.parse(JSON.parse(output))
  if ("error" in result) {
    if (result.error === "limit-exceeded") throw new ArchiveError("limit-exceeded")
    throw new NormalizationError(result.error)
  }
  const omissionReasons = new Map<string, string>(
    result.omissions?.map(
      (omission) =>
        [`pdf/page-${omission.page}`, [omission.reason, ...omission.details].join(":")] as const,
    ),
  )
  const pages = new Map(result.pages.map(({ page, text }) => [page, text]))
  let previous = 0
  for (const { page } of result.pages) {
    if (page < previous && !omissionReasons.has(`pdf/page-${page}`))
      omissionReasons.set(`pdf/page-${page}`, "reordered-content")
    previous = page
  }
  const checked = result.originals.map((digest, index) => {
    const text = pages.get(index + 1)
    if (text !== undefined && pageDigest(text) === digest) return text
    omissionReasons.set(
      `pdf/page-${index + 1}`,
      text === undefined ? "missing-content" : "changed-content",
    )
    return ""
  })
  const chapters = checked.map((text, index) => ({
    path: `pdf/page-${index + 1}`,
    role: "main-chapter" as const,
    blocks: text.trim()
      ? [{ text, locator: { kind: "pdf" as const, page: index + 1 }, pageLabel: String(index + 1) }]
      : [],
  }))
  const skipped = chapters
    .filter((chapter) => !chapter.blocks.length || omissionReasons.has(chapter.path))
    .map((chapter) => ({
      path: chapter.path,
      role: "main-chapter" as const,
      reason: omissionReasons.get(chapter.path) ?? "no-selectable-text",
    }))
  const originals = checked.map((text, index) => ({
    path: `pdf/page-${index + 1}`,
    role: "main-chapter" as const,
    text: text.trim() ? text : "",
  }))
  return {
    originals,
    chapters,
    skipped,
    pages: [],
    coverage: skipped.length ? "partial" : "complete",
  }
}
