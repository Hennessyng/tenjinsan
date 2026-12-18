import {
  analysisCacheKey,
  BlockId,
  chapterFindings,
  contentDigest,
  type ExternalAttempt,
  type Job,
  type NormalizationRevision,
  ResourcePath,
  type StudySetupRevision,
  type WholeBookPreparation,
} from "@reading-studio/contracts"
import { localRequestBytes, type ProviderAuthority } from "@reading-studio/providers"
import { z } from "zod"
import { BookMapError } from "./book-map-output.ts"
import { bookMapRequest } from "./book-map-request.ts"
import { prepareBookMapScope } from "./book-map-scope.ts"
import { savedOutput, wholeBookJobId } from "./whole-book-context.ts"
import { ChapterOutput, linkChapter } from "./whole-book-output.ts"

type Ready = Extract<ReturnType<typeof prepareBookMapScope>, { kind: "ready" }>

export function measuredReading(
  setup: StudySetupRevision,
  source: NormalizationRevision,
  plan: Ready,
) {
  if (!setup.batchedVerificationReserve || setup.analysis.provider !== "chatgpt-subscription")
    return undefined
  const bytes = plan.windows.map((window) =>
    localRequestBytes("chatgpt-subscription", bookMapRequest(setup, source, window)),
  )
  const key = [
    setup.id,
    analysisCacheKey(setup.analysis),
    setup.batchedVerificationReserve.id,
    bytes,
  ]
  return { identity: contentDigest(JSON.stringify(key)), bytes }
}

export function savedReading(
  execution: ProviderAuthority["storage"]["execution"],
  setup: StudySetupRevision,
  source: NormalizationRevision,
) {
  const plan = prepareBookMapScope(setup, source)
  if (plan.kind !== "ready") return null
  const key = analysisCacheKey(setup.analysis)
  const grantId = `grant-${setup.id}`
  try {
    const measured = measuredReading(setup, source, plan)
    if (!measured) return null
    const ordinals = new Map<string, number>()
    for (const resource of source.resources) {
      if (resource.status === "included")
        resource.blocks.forEach((block, i) => {
          ordinals.set(block.id, i + 1)
        })
    }
    const parts = plan.windows.map((window, index) => {
      const id = wholeBookJobId({ setup, key, grantId }, "map", index)
      const job = execution.getJob(id)
      const groupId = window.groupId
      if (!groupId || !job || job.setupRevisionId !== setup.id || job.grant.id !== grantId)
        throw new BookMapError("missing-receipt")
      const original = window.ranges ?? [window]
      const ranges = original.map(({ resourcePath, blockId, start, end }) => ({
        resourcePath: ResourcePath.parse(resourcePath),
        blockId: BlockId.parse(blockId),
        block: ordinals.get(blockId),
        start,
        end,
      }))
      const output = savedOutput(execution, job, ChapterOutput)
      const map = output?.data.complete
        ? linkChapter({ setup, partId: id, groupId, ranges: original, output: output.data })
        : null
      const attempts = execution.listAttempts(job.runId)
      const status = primaryStatus(job, !!map, attempts)
      return {
        id,
        groupId,
        status,
        attempts,
        ranges,
        notes: map ? [...new Set(chapterFindings(map).map((f) => f.text))] : [],
      }
    })
    const totals = readingProgress(source, { parts }, setup.analysis.scope.selected)
    if (!totals) return null
    return {
      measured,
      totals,
      parts: parts.map(({ attempts, ...part }) => ({ ...part, dispatched: dispatched(attempts) })),
      omissions: source.omissions?.length ?? 0,
    }
  } catch (error) {
    if (
      error instanceof BookMapError ||
      error instanceof SyntaxError ||
      error instanceof z.ZodError
    )
      return null
    throw error
  }
}

type Attempts = readonly Pick<ExternalAttempt, "state">[]
type PrimaryPart = Pick<WholeBookPreparation["parts"][number], "ranges" | "status"> & {
  readonly attempts: Attempts
}

function dispatched(attempts: Attempts) {
  return attempts.some((attempt) => attempt.state !== "prepared")
}

export function primaryStatus(
  job: Pick<Job, "state"> | null,
  complete: boolean,
  attempts: Attempts,
): WholeBookPreparation["parts"][number]["status"] {
  if (complete) return "complete"
  if (job?.state === "failed" || job?.state === "cancelled") return "failed"
  if (attempts.at(-1)?.state === "outcome_unknown") return "uncertain"
  if (dispatched(attempts)) return "transmitted"
  return job?.state === "running" ? "pending" : "unsent"
}

export function readingProgress(
  source: NormalizationRevision,
  book: { readonly parts: readonly PrimaryPart[] },
  selected?: StudySetupRevision["analysis"]["scope"]["selected"],
) {
  const extracted = source.resources.flatMap((resource) =>
    resource.status === "included"
      ? resource.blocks.filter((b) => b.text.length).map((b) => ({ ...b, path: resource.path }))
      : [],
  )
  const reviewed = new Set(selected?.flatMap((item) => item.blockIds))
  const blocks = selected ? extracted.filter((block) => reviewed.has(block.id)) : extracted
  const counts = { complete: 0, transmitted: 0, uncertain: 0, unsent: 0, pending: 0, failed: 0 }
  let index = 0
  let cursor = 0
  let transmitted = 0
  for (const part of book.parts) {
    const sent = dispatched(part.attempts)
    for (const range of part.ranges) {
      if (range.start === range.end) continue
      const block = blocks[index]
      if (
        !block ||
        block.id !== range.blockId ||
        block.path !== range.resourcePath ||
        range.start !== cursor ||
        range.end <= cursor ||
        range.end > block.text.length
      )
        return null
      counts[part.status] += range.end - range.start
      if (sent) transmitted += range.end - range.start
      cursor = range.end
      if (cursor === block.text.length) {
        index++
        cursor = 0
      }
    }
  }
  if (!blocks.length || index !== blocks.length) return null
  return {
    extraction: source.coverage,
    recovered: extracted.reduce((total, block) => total + block.text.length, 0),
    included: blocks.reduce((total, block) => total + block.text.length, 0),
    planned: Object.values(counts).reduce((total, count) => total + count, 0),
    processed: counts.complete,
    transmitted,
    uncertain: counts.uncertain,
    unsent: counts.unsent,
    pending: counts.pending,
    failed: counts.failed,
  }
}
