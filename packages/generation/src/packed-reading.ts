import {
  BatchedVerificationReceipt,
  type BookSynthesis,
  batchedVerificationComplete,
  type ChapterPartMap,
  chapterFindings,
  contentDigest,
  StudySetupRevision,
  synthesisFindings,
} from "@reading-studio/contracts"
import {
  localRequestBytes,
  type StructuredRequest,
  structuredRequest,
} from "@reading-studio/providers"
import { OfflineReceipts, type OfflineRun, OfflineStop } from "@reading-studio/storage"
import { z } from "zod"
import { planBatchedVerification } from "./batched-verification-packing.ts"
import { approveBatchedVerification } from "./batched-verification-plan.ts"
import { batchRequestFits } from "./batched-verification-request.ts"
import { batchOriginals } from "./batched-verification-source.ts"
import { headingPreview } from "./heading-preview.ts"
import { plannedWindowOriginals } from "./verification-room.ts"
import {
  ChapterOutput,
  linkChapter,
  SynthesisOutput,
  wholeBookInstructions,
} from "./whole-book-output.ts"
import { linkSynthesis } from "./whole-book-stages.ts"

export async function readPackedOffline(
  input: Parameters<typeof headingPreview>[0],
  respond: (request: StructuredRequest) => unknown,
  run?: OfflineRun,
) {
  const journal = run ? new OfflineReceipts(run) : undefined
  try {
    const binding = contentDigest(JSON.stringify(["packed-offline-1", input]))
    journal?.bind(binding)
    const reading: { bytes: number; inputTokens: number; outputTokens: number }[] = []
    const result = await orderedReading(input, (request) => {
      reading.push({
        bytes: localRequestBytes("chatgpt-subscription", request),
        inputTokens: input.capacity.countInputTokens(request),
        outputTokens: request.settings.maxOutputTokens,
      })
      if (!journal) return respond(request)
      const key = contentDigest(JSON.stringify([binding, request]))
      return journal.next(key, () => respond(request))
    })
    return { ...result, reading }
  } catch (error) {
    if (!(error instanceof OfflineStop)) throw error
    const outcome = error.reason === "paused" ? "paused" : "blocked"
    return { outcome, dispatch: false, reason: error.reason } as const
  } finally {
    journal?.close()
  }
}

async function orderedReading(
  input: Parameters<typeof headingPreview>[0],
  respond: (request: StructuredRequest) => unknown,
) {
  const plan = await headingPreview(input)
  const blocked = { outcome: "blocked", dispatch: false } as const
  if (plan.kind !== "ready") return blocked
  const parentCount = plan.windows.length > 2 ? Math.ceil(plan.windows.length / 2) : 0
  const reserved = plan.minimumAttempts + 2 * parentCount
  if (reserved > Math.min(64, input.cap) - input.used) return blocked
  const originals = batchOriginals(input)
  const windows = plan.windows.map((w) => plannedWindowOriginals(originals, w.ranges))
  const parts = plan.windows.map((w) => ({
    groupId: w.groupId,
    ranges: w.ranges.map(({ resourcePath, blockId, start, end }) => ({
      resourcePath,
      blockId,
      start,
      end,
    })),
  }))
  const setup = StudySetupRevision.parse({
    ...input.setup,
    analysis: {
      ...input.setup.analysis,
      processing: { ...input.setup.analysis.processing, plan: parts },
    },
  })
  const execution = { ...input, setup }
  const approval = approveBatchedVerification(execution, windows, {
    maxFindingBatches: 1,
    cap: input.cap,
    used: input.used,
  })
  if (approval.kind !== "ready") return { ...blocked, reason: approval.reason }
  const maps: ChapterPartMap[] = []
  for (const [index, window] of plan.windows.entries()) {
    const part = parts[index]
    if (!part) return blocked
    const raw = await respond(window.request)
    if (raw === null) return { ...blocked, outcome: "interrupted" as const, completed: maps.length }
    const parsed = ChapterOutput.safeParse(raw)
    if (!parsed.success || !parsed.data.complete) return blocked
    const map = linkChapter({
      setup,
      output: parsed.data,
      ranges: window.ranges,
      groupId: part.groupId,
      partId: `wb-${contentDigest(part.groupId)}`,
    })
    const cited = new Set<string>(
      chapterFindings(map).flatMap((f) => f.sources.map((s) => s.blockId)),
    )
    const covered = new Set(
      window.ranges.flatMap((r, i) => (cited.has(r.blockId) ? [window.membership[i]] : [])),
    )
    if (!window.sections.every((section) => covered.has(section))) return blocked
    maps.push(map)
  }
  const children = plan.windows.map(({ sections, membership }, index) => ({
    sections,
    membership,
    partId: maps[index]?.partId,
  }))
  const parents: BookSynthesis[] = []
  const ranges = plan.windows.flatMap((w) => w.ranges)
  const combine = async (start: number, parent: boolean) => {
    const end = parent ? start + 2 : maps.length
    const selected = maps.slice(start, end)
    const groups = selected.map((map) => map.groupId)
    const kind = parent ? "packed-parent" : "book-synthesis"
    const branch = children.slice(start, end)
    const lineage = selected.map(({ groupId, partId }) => ({ groupId, partId }))
    const payload =
      parent || !parents.length
        ? { kind, maps: selected, children: branch }
        : { kind, maps: lineage, parents, children: branch }
    const request = structuredRequest({
      model: setup.analysis.model,
      settings: setup.analysis.settings,
      schema: z.toJSONSchema(SynthesisOutput, { reused: "ref" }),
      instruction: wholeBookInstructions.synthesis,
      blocks: [payload],
      signal: new AbortController().signal,
    })
    if (!batchRequestFits(execution, request, 0)) return null
    const result = SynthesisOutput.safeParse(await respond(request))
    if (!result.success || !result.data.complete) return null
    if (JSON.stringify(result.data.representedGroupIds) !== JSON.stringify(groups)) return null
    return linkSynthesis({
      setup,
      output: { data: result.data, strategy: "complete-maps" },
      maps: selected,
      groups,
      ranges,
      id: `wb-${contentDigest(JSON.stringify([plan.identity, kind, start]))}`,
    })
  }
  for (let index = 0; index < parentCount; index++) {
    const parent = await combine(index * 2, true)
    if (!parent) return blocked
    parents.push(parent)
  }
  const root = await combine(0, false)
  if (!root) return blocked
  const synthesis = {
    ...root,
    progression: [...parents.flatMap(synthesisFindings), ...root.progression],
  }
  const matrix = planBatchedVerification(
    execution,
    { reserve: approval.reserve, windows },
    { maps, synthesis },
  )
  if (matrix.kind !== "ready") return blocked
  const receipts: BatchedVerificationReceipt[] = []
  for (const task of matrix.requests) {
    const receipt = BatchedVerificationReceipt.safeParse({
      targetId: task.target.id,
      output: await respond(task.request),
    })
    if (!receipt.success) return blocked
    receipts.push(receipt.data)
  }
  if (!batchedVerificationComplete(matrix.manifest, receipts)) return blocked
  return {
    outcome: "checked-offline" as const,
    dispatch: false,
    children,
    parents,
    root,
    reserved,
    manifest: matrix.manifest,
    receipts,
  }
}
