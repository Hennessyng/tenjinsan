import {
  BATCHED_VERIFICATION_VERSION,
  type NormalizationRevision,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { localEnvelopes, wholeBookAllowance } from "@reading-studio/generation"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"

type SourcePreview = NonNullable<ReturnType<Storage["fullBookConsent"]["planning"]>>

export function sourceUsage(prior: SourcePreview) {
  const { spent, held, unknown, pending, awaitingOwner, usageUnknown } = prior
  const ceiling = prior.shared?.total_limit ?? 64
  return {
    ceiling,
    sharedReserved: prior.shared?.reserved_total ?? null,
    restored: prior.shared?.kind === "restored",
    spent,
    held,
    unknown,
    pending,
    awaitingOwner,
    usageUnknown,
    headroom: Math.max(0, ceiling - spent - held),
  }
}

function minimum(windows: number) {
  const budget = wholeBookAllowance({
    windows,
    cap: 64,
    used: 0,
    verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 },
  })
  return {
    windows,
    attempts: budget.plannedAttempts,
    shortfall: Math.max(0, budget.plannedAttempts - budget.cap),
  }
}

export function localComparison(
  source: NormalizationRevision,
  prior?: SourcePreview | null,
  setup?: StudySetupRevision,
) {
  const omissions = source.omissions ?? []
  const summary = {
    dispatch: false,
    usage: prior ? sourceUsage(prior) : null,
    coverage: source.coverage,
    omissions: omissions.length,
    images: source.assets?.length ?? 0,
    excluded: source.resources.filter((r) => r.status === "excluded").length,
    losses: omissions.filter((o) => o.reason.endsWith("-content")).length,
  } as const
  const limited = { ...summary, kind: "unavailable" } as const
  let groups = 0
  let groupBytes = 0
  let bytes = 0
  let separate = 0
  let units = 0
  let blocks = 0
  const windows = (size: number) => Math.ceil(size / MAX_PROVIDER_REQUEST_BYTES)
  for (const resource of source.resources) {
    if (resource.status !== "included") continue
    for (const block of resource.blocks) {
      units += block.text.length
      if (++blocks > 100_000 || units > 2_097_152) return limited
      if (!block.text.length) continue
      if (!groups || block.heading) {
        separate += windows(groupBytes)
        groupBytes = 0
        groups++
      }
      const length = Buffer.byteLength(JSON.stringify(block.text)) - 2
      bytes += length
      groupBytes += length
    }
  }
  if (!bytes) return limited
  return {
    ...summary,
    kind: "minimum",
    envelopes: setup ? localEnvelopes(setup, source) : null,
    bytes,
    groups,
    ceiling: MAX_PROVIDER_REQUEST_BYTES,
    separate: minimum(separate + windows(groupBytes)),
    combined: minimum(windows(bytes)),
  } as const
}
