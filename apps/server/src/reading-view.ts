import {
  contentDigest,
  type NormalizationRevision,
  type SourceSpan,
} from "@reading-studio/contracts"

export function readingView(
  source: NormalizationRevision,
  findings: readonly { readonly text: string; readonly sources: readonly SourceSpan[] }[],
  direction: { readonly route: readonly number[]; readonly choice: string | null },
) {
  const spans = new Map<string, SourceSpan>()
  for (const finding of findings) {
    for (const span of finding.sources) {
      const resource = source.resources.find((entry) => entry.path === span.resourcePath)
      if (resource?.status !== "included") return null
      const block = resource.blocks.find((entry) => entry.id === span.blockId)
      if (
        !block ||
        span.normalizationRevisionId !== source.id ||
        span.editionId !== source.editionId ||
        span.end > block.text.length ||
        block.text.slice(span.start, span.end) !== span.originalFragment
      )
        return null
      spans.set(contentDigest(JSON.stringify(span)), span)
    }
  }
  const passages = direction.route.flatMap((chapter) => {
    const resource = source.resources[chapter]
    if (resource?.status !== "included") return []
    const positions = new Map(resource.blocks.map((block, i) => [block.id, i]))
    return [...spans]
      .filter(([, span]) => span.resourcePath === resource.path)
      .sort(
        ([, a], [, b]) =>
          (positions.get(a.blockId) ?? 0) - (positions.get(b.blockId) ?? 0) || a.start - b.start,
      )
      .map(([anchor, span]) => ({ anchor, chapter, text: span.originalFragment }))
  })
  const first = passages[0]
  const other =
    passages.find((p) => p.chapter !== first?.chapter) ??
    passages.findLast((p) => p.anchor !== first?.anchor && p.text.trim() !== first?.text.trim())
  const compare = direction.choice === "compare"
  if (!first || (compare && !other)) return null
  const question =
    compare && other
      ? {
          en: `What changes between “${first.text}” and “${other.text}”? What stays true?`,
          ja: `「${first.text}」と「${other.text}」を比べて、何が変わり、何が変わらないでしょうか。`,
        }
      : {
          en: `Starting with “${first.text}”, how does the book develop this point?`,
          ja: `「${first.text}」から、本書はこの点をどのように展開しますか。`,
        }
  return { spans, view: { kind: compare ? "comparison" : "sequence", question, passages } }
}
