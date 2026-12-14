import type { ExtractedDocument } from "./document-model.ts"
import type { DocumentFormat } from "./document-policy.ts"

export function inventoryLosses(source: ExtractedDocument, format: DocumentFormat) {
  const extracted = new Map(
    source.chapters.map((chapter, index) => [chapter.path, { chapter, index }]),
  )
  const losses: ExtractedDocument["skipped"][number][] = []
  let previous = -1
  for (const { path, role, text } of source.originals) {
    const entry = extracted.get(path)
    if (!entry) {
      losses.push({ path, role, reason: "missing-content" })
      continue
    }
    extracted.delete(path)
    if (entry.index < previous) losses.push({ path, role, reason: "reordered-content" })
    previous = entry.index
    const xml = format === "epub" || format === "docx"
    const joined = entry.chapter.blocks.map((block) => block.text).join(xml ? " " : "")
    const actual = xml ? joined.replace(/\s+/gu, " ").trim() : joined
    if (text !== actual || role !== entry.chapter.role)
      losses.push({
        path,
        role,
        reason: actual.length < text.length ? "missing-content" : "changed-content",
      })
  }
  for (const [path, { chapter }] of extracted)
    losses.push({ path, role: chapter.role, reason: "unexpected-content" })
  return losses
}
