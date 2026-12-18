import type { NormalizationRevision, StudySetupRevision } from "@reading-studio/contracts"
import type { prepareBookMapScope } from "@reading-studio/generation"

export function preparationInventory(
  source: NormalizationRevision,
  plan: ReturnType<typeof prepareBookMapScope>,
  selected?: StudySetupRevision["analysis"]["scope"]["selected"],
) {
  const reviewed = new Set(selected?.flatMap((item) => item.blockIds))
  const units = new Map(source.resources.map(({ path }, index) => [path, index + 1]))
  const blocks = new Map<string, Readonly<{ unit: number; block: number; section: number }>>()
  const sections = []
  const ancestors: { readonly level: number; readonly section: number }[] = []
  let includedUnits = 0
  let recoveredUnits = 0
  let extractedUnits = 0
  for (const [index, resource] of source.resources.entries()) {
    if (resource.status === "excluded") continue
    if (resource.blocks.some((block) => block.text.length)) extractedUnits++
    for (const [position, block] of resource.blocks.entries()) {
      if (!block.text.length) continue
      if (block.heading || !sections.length) {
        const level = block.heading ?? null
        if (level !== null) while ((ancestors.at(-1)?.level ?? 0) >= level) ancestors.pop()
        sections.push({
          provenance: level === null ? "inferred" : "heading",
          level,
          parent: ancestors.at(-1)?.section ?? null,
        })
        if (level !== null) ancestors.push({ level, section: sections.length })
      }
      blocks.set(block.id, { unit: index + 1, block: position + 1, section: sections.length })
      recoveredUnits += block.text.length
      if (!selected || reviewed.has(block.id)) includedUnits += block.text.length
    }
  }
  const groups = new Map(
    plan.kind === "ready" ? plan.groups?.map(({ id }, i) => [id, i + 1] as const) : [],
  )
  const windows = plan.kind === "ready" ? plan.windows : []
  const ranges = []
  const ordered = blocks.keys()
  let expected = ordered.next().value
  let cursor = 0
  for (const [index, window] of windows.entries()) {
    const group = window.groupId ? groups.get(window.groupId) : null
    if (group === undefined) return null
    for (const { resourcePath, blockId, start, end, text } of window.ranges ?? [window]) {
      if (start === end) continue
      const anchor = blocks.get(blockId)
      if (!anchor || blockId !== expected || start !== cursor) return null
      const resource = source.resources[anchor.unit - 1]
      if (resource?.status !== "included" || resource.path !== resourcePath) return null
      const block = resource.blocks[anchor.block - 1]
      if (
        !block ||
        end <= start ||
        end > block.text.length ||
        block.text.slice(start, end) !== text ||
        /[\uD800-\uDBFF]/u.test(text.charAt(text.length - 1))
      )
        return null
      cursor = end === block.text.length ? 0 : end
      if (!cursor) expected = ordered.next().value
      ranges.push({ ...anchor, group, window: index + 1, start, end })
    }
  }
  if (
    plan.kind === "ready" &&
    (expected !== undefined || !includedUnits || includedUnits !== recoveredUnits)
  )
    return null
  return {
    sourceUnits: source.resources.length,
    extractedUnits,
    blocks: [...blocks.values()],
    textBlocks: blocks.size,
    auditSections: sections.length,
    sections,
    recoveredUnits,
    includedUnits,
    plannedUnits: ranges.reduce((total, range) => total + range.end - range.start, 0),
    ranges,
    recovery:
      source.omissions?.map(({ path }, index) => ({
        unit: units.get(path) ?? null,
        omission: index + 1,
      })) ?? [],
  }
}
