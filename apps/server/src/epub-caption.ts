import type { NormalizationRevision } from "@reading-studio/contracts"

export function captionSpan(
  source: NormalizationRevision,
  chapter: number,
  matches: readonly { position: number; start: number; end: number; text: string }[] | null,
) {
  const resource = source.resources[chapter]
  if (!matches || resource?.status !== "included") return null
  const spans = []
  for (const match of matches) {
    const block = resource.blocks[match.position]
    if (!block || block.text.slice(match.start, match.end) !== match.text) return null
    spans.push({
      blockId: block.id,
      start: match.start,
      end: match.end,
      originalFragment: match.text,
      editionId: source.editionId,
      normalizationRevisionId: source.id,
      resourcePath: resource.path,
      ...(block.pageLabel ? { pageLabel: block.pageLabel } : {}),
    })
  }
  return spans
}
export function previewCaption([span, ...rest]: NonNullable<ReturnType<typeof captionSpan>>) {
  const location = (s: (typeof rest)[number]) => ({
    blockId: s.blockId,
    start: s.start,
    end: s.end,
    text: s.originalFragment,
  })
  return span ? { ...location(span), continuation: rest.map(location) } : null
}
