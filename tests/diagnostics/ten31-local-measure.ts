import {
  type NormalizationRevision,
  VERIFICATION_ROOM_PREPROCESSING_VERSION,
} from "@reading-studio/contracts"
import { measureSourceDocument } from "@reading-studio/ingestion/source-document"
import { reviewedSourceBlocks } from "@reading-studio/providers"
import {
  buildIndex,
  literalMatch,
  originalPassage,
  passages,
  searchText,
} from "../../apps/server/src/prose-search.ts"
import { indexCounts, limits } from "../../apps/server/src/sparse-context.ts"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { eligibleWindowCounts } from "../../packages/generation/src/heading-preview.ts"
import { wholeBookGroups } from "../../packages/generation/src/whole-book-scope.ts"
import { openLocalInput } from "./ten28-local-input.ts"
import { inspectOriginal, inventoryReport } from "./ten28-local-inventory.ts"
import { localPlanningInput } from "./ten28-local-planning.ts"
import { auditSections } from "./ten28-local-summary.ts"

export function measurementLine(counts: Record<string, number>) {
  if ("failed" in counts || !Object.values(counts).every(Number.isSafeInteger))
    throw new TypeError("Measurement unavailable")
  return JSON.stringify(counts)
}

function vectors(blocks: ReturnType<typeof reviewedSourceBlocks>, source: NormalizationRevision) {
  const units = blocks.reduce((n, b) => n + b.text.length, 0)
  const counts = indexCounts()
  const rows = units <= limits.units ? passages(blocks, source.editionHash, counts) : null
  const index = rows && buildIndex(rows, counts)
  const vectorBytes = index ? Buffer.byteLength(JSON.stringify(index)) : 0
  const coverage = {
    exactSearchable: 0,
    prefixOnly: 0,
    navigable: 0,
    emptyExactSearchable: 0,
    emptyPrefixOnly: 0,
    emptyNavigable: 0,
    emptyNumeric: 0,
    emptyJapanese: 0,
    emptyPunctuation: 0,
  }
  if (rows && index && vectorBytes <= limits.bytes) {
    for (const [i, row] of rows.entries()) {
      const doc = index[i]
      if (doc?.id !== row.id) throw new TypeError("Index mismatch")
      const span = originalPassage(source, row)?.span
      if (!span) continue
      coverage.navigable++
      const text = span.originalFragment.trim()
      const prefix = text.slice(0, 256)
      const query = searchText.safeParse(prefix.isWellFormed() ? prefix : prefix.slice(0, -1))
      const searchable = query.success && literalMatch(row.text, query.data)
      const full = searchable && query.data === text
      if (full) coverage.exactSearchable++
      else if (searchable) coverage.prefixOnly++
      if (doc.vector.length) continue
      coverage.emptyNavigable++
      if (full) coverage.emptyExactSearchable++
      else if (searchable) coverage.emptyPrefixOnly++
      if (/^[\p{N}\p{P}\s]+$/u.test(text) && /\p{N}/u.test(text)) coverage.emptyNumeric++
      if (/[\p{Script=Han}ぁ-んァ-ヶ]/u.test(text)) coverage.emptyJapanese++
      if (/^[\p{P}\s]+$/u.test(text)) coverage.emptyPunctuation++
    }
  }
  return {
    ...counts,
    ...coverage,
    units,
    unitLimit: limits.units,
    passageLimit: limits.passages,
    pairLimit: limits.pairs,
    coordinateLimit: limits.coordinates,
    featureLimit: limits.features,
    byteLimit: limits.bytes,
    indexedPassages: index?.length ?? 0,
    unitExcess: Math.max(0, units - limits.units),
    passageExcess: Math.max(0, counts.passages - limits.passages),
    pairExcess: Math.max(0, counts.pairs - limits.pairs),
    coordinateExcess: Math.max(0, counts.coordinates - limits.coordinates),
    vectorBytes,
    vectorByteExcess: Math.max(0, vectorBytes - limits.bytes),
    indexLimited: Number(!index || vectorBytes > limits.bytes),
  }
}

export async function measureBook(selection: string): Promise<Record<string, number>> {
  try {
    await using file = await openLocalInput(selection, "book")
    const before = await file.stat()
    const original = await inspectOriginal(file)
    const { normalization, imageCounts } = await measureSourceDocument(file, {
      title: "Local measurement",
    })
    const after = await file.stat()
    if (before.ctimeMs !== after.ctimeMs || before.size !== after.size) return { failed: 1 }
    const report = inventoryReport(original, normalization)
    const setup = localPlanningInput(normalization, VERIFICATION_ROOM_PREPROCESSING_VERSION)
    const blocks = reviewedSourceBlocks(setup, normalization)
    const assets = normalization.assets ?? []
    const plan = await eligibleWindowCounts({
      setup,
      normalization,
      capacity: bookFixtureCapacity,
      used: 0,
      cap: 64,
    })
    return {
      archiveBytes: before.size,
      spine: report.spine,
      matches: report.matches,
      textLoss: report.textLoss.length,
      headingLoss: report.headingLoss.length,
      missing: report.missing.length,
      orderOrRole: report.orderOrRole.length,
      outsideLoss: report.outsideLoss.length,
      undeclared: report.undeclared.length,
      empty: report.noTextCount,
      omissions: report.declared,
      partial: Number(report.coverage !== "complete"),
      ...original.images,
      ...imageCounts,
      images: assets.length,
      imageOmissions: report.reasons["removed:img"] ?? 0,
      decoded: 0,
      confirmed: 0,
      unreviewed: assets.filter((a) => a.state === "unreviewed").length,
      unsupported: assets.filter((a) => a.state === "unsupported").length,
      unsafe: assets.filter((a) => a.state === "unsafe").length,
      unavailable: assets.filter((a) => a.state === "unavailable").length,
      overLimit: assets.filter((a) => a.state === "over-limit").length,
      auditSections: auditSections(original).length,
      groups: wholeBookGroups(setup, normalization).length,
      eligibleBytes: blocks.reduce((n, block) => n + Buffer.byteLength(block.text), 0),
      cap: 64,
      ...plan,
      ...vectors(blocks, normalization),
    }
  } catch {
    return { failed: 1 }
  }
}
