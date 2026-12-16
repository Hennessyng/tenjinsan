import { join } from "node:path"
import { contentDigest, type NormalizationRevision } from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { validBatchPartition } from "../../packages/generation/src/batched-verification-source.ts"
import { packing } from "../../packages/generation/src/heading-preview.ts"
import { plannedWindowOriginals } from "../../packages/generation/src/verification-room.ts"
import { worksheet } from "./ten31-scenarios.ts"
import { buildTree, executeTree, repairRoom } from "./ten31-tree.ts"

type Scenario = Omit<Parameters<typeof packing>[0], "cap" | "used">

export async function recursiveReport(
  source: NormalizationRevision,
  input: Scenario,
  options: { directory: string; images: number },
) {
  const { originals, proposal, measure } = await packing({ ...input, cap: 64, used: 0 }, repairRoom)
  const blocks = source.resources.flatMap((r) =>
    r.status === "included" ? r.blocks.filter((b) => b.text.length) : [],
  )
  const inventory = blocks.map((b, block) => ({ block, start: 0, end: b.text.length }))
  const omissions = (source.omissions ?? []).map((o) => contentDigest(JSON.stringify(o)))
  const report = {
    recursiveValid: 0,
    recursiveRestarts: 0,
    recursiveOmissions: omissions.length,
    recursiveBlocks: blocks.length,
    recursiveImages: options.images,
    recursiveAuthority: 0,
    recursiveRanges: 0,
    recursiveWindows: 0,
    recursiveReductions: 0,
    recursiveDepth: 0,
    recursiveRoot: 0,
    recursivePeak: 0,
    recursiveLeafPeak: 0,
    recursiveRepair: repairRoom,
    recursiveHeadroom: 0,
    recursiveBase: 0,
    recursiveStress: 0,
    recursiveSupportChecks: 0,
    recursiveOmissionChecks: 0,
    recursiveStressChecks: 0,
    recursiveCheckPeak: 0,
    recursiveRepairPeak: 0,
    recursiveBaseChecks: 0,
    recursiveBaseRepairs: 0,
    recursiveStressRepairs: 0,
  }
  if (proposal.kind !== "ready") return report
  const checked = proposal.windows.map(measure)
  const slices = checked.map((w) => plannedWindowOriginals(originals, w.ranges))
  if (!validBatchPartition(originals, slices) || blocks.length !== originals.length)
    throw new Error("Partition mismatch")
  const positions = new Map(originals.map((span, i) => [span.blockId, i]))
  const windows = slices.map((window) =>
    window.map(({ blockId, start, end }) => {
      const block = positions.get(blockId)
      const original = block === undefined ? null : blocks[block]
      if (block === undefined || !original || !original.text.slice(start, end).isWellFormed())
        throw new Error("Unbound slice")
      return { block, start, end }
    }),
  )
  const peak = Math.max(
    ...checked.map((w) => {
      if (
        !w.fits ||
        !w.checks ||
        w.membership.length !== w.ranges.length ||
        w.membership.some((m) => !m)
      )
        throw new Error("Missing membership")
      return Math.max(
        w.reserved,
        w.checks.representativeMap.bytes,
        w.checks.representativeFindings.bytes,
      )
    }),
  )
  const binding = contentDigest(
    JSON.stringify([source, checked.map((w) => [w.membership, w.groupId, w.reserved, w.checks])]),
  )
  const spec = { binding, source: inventory, windows, omissions }
  const tree = buildTree(spec)
  const headroom = MAX_PROVIDER_REQUEST_BYTES - Math.max(peak, tree.peak)
  if (headroom < repairRoom) throw new Error("Repair overflow")
  const path = join(options.directory, "structure.sqlite")
  const first = await executeTree(spec, tree, {
    mode: "create",
    path,
    limit: tree.nodes.length - 1,
  })
  const next = await executeTree(spec, tree, { mode: "resume", path, limit: 1 })
  const replay = await executeTree(spec, tree, { mode: "resume", path, limit: 0 })
  if (
    first.complete ||
    first.created !== tree.nodes.length - 1 ||
    !next.complete ||
    next.created !== 1 ||
    !replay.complete ||
    replay.created
  )
    throw new Error("Incomplete restart")
  const reductions = tree.nodes.length - windows.length
  const checks = tree.nodes.flatMap((node) => node.checks)
  const verification = (batches: number) => checks.filter((check) => check.batch <= batches).length
  if (verification(1) !== 2 * reductions || verification(4) !== 8 * reductions)
    throw new Error("Missing checks")
  const estimate = (batches: number, sections: number, followUps: number) => {
    const budget = worksheet({
      windows: windows.length,
      images: options.images,
      grouped: false,
      sections,
      followUps,
      batches,
      budget: 64,
      prior: 0,
    })
    return budget.reserved + 2 * (reductions - 1 + verification(batches))
  }
  const base = estimate(1, 1, 0),
    stress = estimate(4, 2, 1)
  return {
    ...report,
    recursiveValid: 1,
    recursiveRestarts: 1,
    recursiveRanges: windows.flat().length,
    recursiveWindows: windows.length,
    recursiveReductions: reductions,
    recursiveSupportChecks: reductions,
    recursiveOmissionChecks: reductions,
    recursiveStressChecks: verification(4),
    recursiveBaseChecks: verification(1),
    recursiveRepairPeak: Math.max(
      ...checks.map((c) => c.repairBytes),
      ...tree.nodes.map((n) => n.repairBytes),
    ),
    recursiveBaseRepairs: base / 2,
    recursiveStressRepairs: stress / 2,
    recursiveCheckPeak: Math.max(...tree.nodes.map((n) => n.checkBytes)),
    recursiveDepth: tree.levels,
    recursiveRoot: tree.rootBytes,
    recursivePeak: tree.peak,
    recursiveLeafPeak: peak,
    recursiveHeadroom: headroom,
    recursiveBase: base,
    recursiveStress: stress,
  }
}
