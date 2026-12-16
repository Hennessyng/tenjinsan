import {
  BATCHED_VERIFICATION_VERSION,
  contentDigest,
  VERIFICATION_ROOM_PREPROCESSING_VERSION,
} from "@reading-studio/contracts"
import {
  bookSourcePayload,
  legacyLocalReservationBytes,
  localRequestBytes,
  ProviderError,
  requestFitsCapacity,
  requireRouteCapacity,
  reviewedSourceBlocks,
  sourceInput,
  structuredRequest,
} from "@reading-studio/providers"
import { type AdaptivePlanInput, packMeasuredGroups } from "./adaptive-book-plan.ts"
import { batchOriginals, validBatchPartition } from "./batched-verification-source.ts"
import type { SourceWindow } from "./book-map-output.ts"
import { bookMapRequest } from "./book-map-request.ts"
import { plannedWindowOriginals, verificationRoomAssessment } from "./verification-room.ts"
import { wholeBookAllowance } from "./whole-book-budget.ts"
import { chapterWireSchema, mapInstruction } from "./whole-book-output.ts"
import { groupMetadata, wholeBookGroups } from "./whole-book-scope.ts"

const version = "cross-heading-preview-1"
type Input = Pick<AdaptivePlanInput, "setup" | "normalization" | "capacity" | "cap" | "used">

export async function eligibleWindowCounts(input: Input) {
  const pack = await packing(input)
  const attempts = (windows: number) =>
    wholeBookAllowance({
      windows,
      cap: input.cap,
      used: input.used,
      verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 },
    }).plannedAttempts
  const oldWindows = pack.current.kind === "ready" ? pack.current.windows.length : 0
  const crossWindows = pack.proposal.kind === "ready" ? pack.proposal.windows.length : 0
  return {
    oldWindows,
    crossWindows,
    oldLimited: Number(!oldWindows),
    crossLimited: Number(!crossWindows),
    oldAttempts: oldWindows ? attempts(oldWindows) : 0,
    crossAttempts: crossWindows ? attempts(crossWindows) : 0,
  }
}

export async function headingPreview(input: Input) {
  const { setup, normalization, capacity, cap, used } = input
  const processing = setup.analysis.processing
  const blocks = reviewedSourceBlocks(setup, normalization)
  const unsent = blocks.map(({ resourcePath, blockId, start, end }) => ({
    resourcePath,
    blockId,
    start,
    end,
  }))
  const base = { version, dispatch: false, unsent } as const
  const limited = (reason: string) => ({ ...base, kind: "limited" as const, reason })
  if (
    processing?.preprocessingVersion !== VERIFICATION_ROOM_PREPROCESSING_VERSION ||
    processing.synthesisVersion !== BATCHED_VERIFICATION_VERSION ||
    processing.plan ||
    processing.batchReserveId ||
    setup.batchedVerificationReserve ||
    setup.analysis.purpose ||
    setup.analysis.provider !== "chatgpt-subscription"
  )
    return limited("fresh-draft-required")
  if (normalization.coverage !== "complete") return limited("recovery-required")
  if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(cap) || cap < 0)
    return limited("unknown-allowance")
  try {
    requireRouteCapacity(setup, capacity)
    if (capacity.id !== processing.capacityId) return limited("capacity-unknown")
    const { originals, current, proposal, measure } = await packing(input)
    if (proposal.kind === "limited")
      return limited(
        proposal.reason === "capacity-limit" ? proposal.reason : "analysis-window-limit",
      )
    const windows = proposal.windows.map(measure)
    const partition = windows.map((w) => plannedWindowOriginals(originals, w.ranges))
    if (
      !windows.length ||
      !validBatchPartition(originals, partition) ||
      windows.some((w) => !w.fits)
    )
      return limited("invalid-source-partition")
    const allowance = wholeBookAllowance({
      windows: windows.length,
      cap,
      used,
      verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 },
    })
    const summary = {
      ...base,
      windows,
      currentWindows: current.kind === "ready" ? current.windows.length : null,
      minimumAttempts: allowance.plannedAttempts,
      shortfall: Math.max(0, allowance.plannedAttempts - allowance.remaining),
      identity: contentDigest(JSON.stringify([version, normalization.id, setup.analysis, windows])),
    }
    return summary.shortfall
      ? { ...summary, kind: "limited" as const, reason: "attempt-budget-limit" }
      : { ...summary, kind: "ready" as const }
  } catch (error) {
    if (error instanceof ProviderError) return limited(error.code)
    throw error
  }
}

export async function packing(input: Input, extraRoom = 0) {
  if (!Number.isSafeInteger(extraRoom) || extraRoom < 0) throw new RangeError("Invalid headroom")
  const { setup, normalization, capacity } = input
  const blocks = reviewedSourceBlocks(setup, normalization)
  const originals = batchOriginals(input)
  const groups = wholeBookGroups(setup, normalization)
  const owners = new Map(
    groups.flatMap((group) => group.ranges.map((r) => [r.blockId, groupMetadata(group)] as const)),
  )
  const measure = (window: SourceWindow) => {
    const ranges = window.ranges ?? [window]
    const sections = new Map<string, ReturnType<typeof groupMetadata>>()
    for (const range of ranges) {
      const owner = owners.get(range.blockId)
      if (!owner) throw new ProviderError("unauthorized")
      sections.set(owner.id, owner)
    }
    const proposed = window.groupId === version
    const groupId = proposed
      ? `packed-${contentDigest(JSON.stringify([version, normalization.id, window.blockId, window.start]))}`
      : (window.groupId ?? version)
    const membership = ranges.map((range) => owners.get(range.blockId)?.id)
    const request = proposed
      ? structuredRequest({
          model: setup.analysis.model,
          settings: setup.analysis.settings,
          schema: chapterWireSchema,
          instruction: mapInstruction(setup),
          signal: new AbortController().signal,
          blocks: [
            { kind: "chapter-map", groupId, sections: [...sections.values()], membership },
            ...bookSourcePayload(sourceInput(blocks, window)),
          ],
        })
      : bookMapRequest(setup, normalization, window)
    const reserved = legacyLocalReservationBytes("chatgpt-subscription", request)
    const scope = plannedWindowOriginals(originals, ranges)
    const check = verificationRoomAssessment(input, { originals: scope, groupId })
    return {
      groupId,
      request,
      ranges,
      membership,
      sections: [...sections.keys()],
      serializedBytes: localRequestBytes("chatgpt-subscription", request),
      reserved,
      inputTokens: capacity.countInputTokens(request),
      outputTokens: request.settings.maxOutputTokens,
      checks: check.measurements,
      fits:
        check.fits &&
        requestFitsCapacity(request, reserved + extraRoom, capacity) &&
        (!extraRoom ||
          (check.measurements !== null &&
            check.measurements.representativeMap.freeBytes >= extraRoom &&
            check.measurements.representativeFindings.freeBytes >= extraRoom)),
    }
  }
  const limits = {
    needsText: true,
    allows: (count: number) => count <= 128,
    fits: async (part: SourceWindow) => measure(part).fits,
  }
  const current = await packMeasuredGroups(groups, limits)
  const ranges = groups.flatMap((group) => group.ranges)
  const proposal = await packMeasuredGroups([{ id: version, ranges }], limits)
  return { originals, current, proposal, measure }
}
