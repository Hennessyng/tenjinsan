import type { NormalizationRevision } from "@reading-studio/contracts"
import type { prepareBookMapScope } from "@reading-studio/generation"

export function preparationInventory(
  source: NormalizationRevision,
  plan: ReturnType<typeof prepareBookMapScope>,
) {
  const units = new Map(source.resources.map(({ path }, index) => [path, index + 1]))
  const blocks = new Map<string, Readonly<{ unit: number; block: number; section: number }>>()
  let auditSections = 0
  let includedUnits = 0
  for (const [index, resource] of source.resources.entries()) {
    if (resource.status === "excluded") continue
    for (const [position, block] of resource.blocks.entries()) {
      if (!block.text.length) continue
      if (block.heading || !auditSections) auditSections++
      blocks.set(block.id, { unit: index + 1, block: position + 1, section: auditSections })
      includedUnits += block.text.length
    }
  }
  const groups = new Map(
    plan.kind === "ready" ? plan.groups?.map(({ id }, i) => [id, i + 1] as const) : [],
  )
  const windows = plan.kind === "ready" ? plan.windows : []
  const ranges = []
  for (const [index, window] of windows.entries()) {
    const group = window.groupId ? groups.get(window.groupId) : null
    if (group === undefined) return null
    for (const { resourcePath, blockId, start, end } of window.ranges ?? [window]) {
      if (start === end) continue
      const anchor = blocks.get(blockId)
      if (!anchor) return null
      const resource = source.resources[anchor.unit - 1]
      if (resource?.status !== "included" || resource.path !== resourcePath) return null
      const block = resource.blocks[anchor.block - 1]
      if (!block || start < 0 || end < start || end > block.text.length) return null
      ranges.push({ ...anchor, group, window: index + 1, start, end })
    }
  }
  return {
    sourceUnits: source.resources.length,
    textBlocks: blocks.size,
    auditSections,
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
