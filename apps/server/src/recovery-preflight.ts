import {
  contentDigest,
  Digest,
  NormalizationRevisionId,
  recoveryReview,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { LiveStudyGuardError, type Storage } from "@reading-studio/storage"
import { z } from "zod"
import { sourceUsage } from "./local-comparison.ts"

const Preflight = z.strictObject({
  action: z.literal("preflight"),
  expected: NormalizationRevisionId,
  selected: z
    .array(z.strictObject({ order: z.number().int().positive(), digest: Digest }))
    .min(1)
    .max(256),
  binding: Digest.optional(),
})

export function localRecovery(
  storage: Storage | undefined,
  { owner, setup }: { readonly owner: string; readonly setup: StudySetupRevision },
  body: unknown,
) {
  if (!storage) return null
  const request = Preflight.safeParse(body)
  if (!request.success) return storage.knowledge.local(owner, setup.id, body)
  const { selected, expected, binding } = request.data
  const state = storage.knowledge.status(owner, setup.id)
  if (state?.state !== "open" || state.revision !== expected || state.busy) return null
  const source = storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  if (!source || source.id !== expected || source.editionHash !== setup.analysis.editionHash)
    return null

  const images = []
  const seen = new Set<number>()
  for (const { order, digest } of selected) {
    const asset = source.assets?.[order - 1]
    if (asset?.state !== "unreviewed" || asset.digest !== digest || seen.has(order)) return null
    seen.add(order)
    const review = recoveryReview(source, {
      revision: expected,
      original: source.editionHash,
      asset,
      stage: "interpret",
      category: "image",
      decision: "undecided",
      recipient: "synthetic-only",
    })
    if (!review.selection) return null
    images.push({ order, identity: review.identity, base64Bytes: 4 * Math.ceil(asset.bytes / 3) })
  }

  const prior = storage.fullBookConsent.planning(owner, source.editionHash)
  const usage = prior && sourceUsage(prior)
  const guard = storage.liveStudyGuard
  let studyRemaining: number | null = null
  try {
    const limit = guard.limit(setup.id)
    studyRemaining = Math.max(0, limit - (guard.target ? guard.used() : 0))
  } catch (error) {
    if (!(error instanceof LiveStudyGuardError)) throw error
  }
  const remaining =
    usage && !usage.restored && studyRemaining !== null
      ? Math.min(usage.headroom, studyRemaining)
      : null
  const count = images.length
  const minimum = { interpret: count, check: count, total: 2 * count }
  const shortfall = remaining === null ? null : Math.max(0, minimum.total - remaining)
  const ceiling = MAX_PROVIDER_REQUEST_BYTES
  const oversized = images.filter((image) => image.base64Bytes >= ceiling).map(({ order }) => order)
  const snapshot = contentDigest(
    JSON.stringify(["recovery-plan-1", owner, setup, images, prior, studyRemaining, ceiling]),
  )
  if (binding && binding !== snapshot) return null
  return {
    scope: "recovery-only",
    binding: snapshot,
    accepted: false,
    dispatch: false,
    authorizedAttempts: 0,
    reason: shortfall
      ? "over-budget"
      : remaining === null
        ? "budget-unknown"
        : oversized.length
          ? "inline-overflow"
          : "capacity-unknown",
    minimum,
    budget: { usage, studyRemaining, remaining, shortfall },
    capability: {
      ceiling,
      images,
      oversized,
      interpretBytes: null,
      checkBytes: null,
      inputTokens: null,
      outputLimit: null,
      contextTokens: null,
      evidence: null,
    },
  } as const
}
