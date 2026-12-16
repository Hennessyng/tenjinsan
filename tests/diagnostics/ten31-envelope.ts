import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"

// Lower bound for whole-book-parents.ts: omit instructions, schema, escaping and all findings.
export function rootFloor(groups: readonly string[]) {
  if (groups.length <= 2) return 0
  const id = `wb-${"0".repeat(64)}`
  const maps = groups.map((groupId) => ({ groupId, partId: id, qualifications: [] }))
  const parents = Array.from({ length: Math.ceil(groups.length / 2) }, (_, i) => {
    const branch = maps.slice(i * 2, i * 2 + 2)
    return {
      id,
      parts: branch.map((m) => m.partId),
      synthesis: {
        complete: true,
        representedGroupIds: [...new Set(branch.map((m) => m.groupId))],
        thesis: [],
        progression: [],
        connections: [],
        conflicts: [],
        changesOfPosition: [],
        uncertainties: [],
      },
    }
  })
  return Buffer.byteLength(
    JSON.stringify({ kind: "book-synthesis", groupIds: [...new Set(groups)], parents, maps }),
  )
}

export function sizes() {
  return {
    measuredMessages: 0,
    mapBytes: 0,
    omissionBytes: 0,
    findingBytes: 0,
    repairOverflows: 0,
    rootFloorBytes: 0,
    rootOversize: 0,
  }
}

export function recordRoot(metrics: ReturnType<typeof sizes>, groups: readonly string[]) {
  metrics.rootFloorBytes = rootFloor(groups)
  metrics.rootOversize = Number(metrics.rootFloorBytes > MAX_PROVIDER_REQUEST_BYTES)
}
