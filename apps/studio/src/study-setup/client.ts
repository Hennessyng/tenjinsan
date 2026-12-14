import { Provider } from "@reading-studio/contracts/provider"
import {
  PreparationReview,
  SetupAnalysisProgress,
  SetupSchedulingFailure,
} from "@reading-studio/contracts/setup-progress"
import { NormalizationRevision } from "@reading-studio/contracts/source"
import {
  SubscriptionDestination,
  SubscriptionModelAccess,
} from "@reading-studio/contracts/subscriptions"
import { z } from "zod"

// Stored setups may still carry a historical scope kind; review displays it unchanged.
const Scope = z.enum(["whole-document", "all-main-chapters", "partial"])
const count = z.number().int().nonnegative()
const Estimate = z.object({ windows: count, attempts: count, shortfall: count })
const Envelope = z.object({
  count,
  total: count,
  max: count,
  repairMax: count,
  over: count,
  repairsOver: count,
})
const Losses = z.object({
  usage: z
    .object({
      spent: count,
      held: count,
      pending: count,
      unknown: count,
      awaitingOwner: count,
      usageUnknown: count,
      headroom: count,
      ceiling: count,
      sharedReserved: count.nullable(),
      restored: z.boolean(),
    })
    .nullish(),
  dispatch: z.literal(false),
  coverage: z.enum(["complete", "partial"]),
  omissions: count,
  images: count,
  excluded: count,
  losses: count,
})
export const Comparison = z.discriminatedUnion("kind", [
  Losses.extend({ kind: z.literal("unavailable") }),
  Losses.extend({
    kind: z.literal("minimum"),
    envelopes: z.object({ map: Envelope, omission: Envelope, findings: Envelope }).nullish(),
    groups: count,
    bytes: count,
    ceiling: count,
    separate: Estimate,
    combined: Estimate,
  }),
])
export const SetupChoices = z.object({
  comparison: Comparison.optional(),
  normalization: NormalizationRevision,
  choices: z.array(
    z.object({
      provider: Provider,
      model: z.string(),
      label: z.string(),
      access: SubscriptionModelAccess.optional(),
    }),
  ),
  deployment: z.enum(["local", "hosted"]).optional(),
})
export const SetupReview = z.object({
  comparison: Comparison.optional(),
  setup: z.object({
    id: z.string(),
    analysis: z.object({
      provider: Provider,
      model: z.string(),
      destination: SubscriptionDestination.optional(),
      processing: z.object({ inferencePolicyVersion: z.string().optional() }).optional(),
      normalizationRevisionId: z.string(),
      scope: z.object({
        kind: Scope,
        selected: z.array(z.object({ resourcePath: z.string(), blockIds: z.array(z.string()) })),
      }),
    }),
  }),
  normalization: NormalizationRevision,
  available: z.boolean(),
  deployment: z.enum(["local", "hosted"]).optional(),
  preparation: PreparationReview.optional(),
  access: SubscriptionModelAccess.optional(),
  reviewUrl: z.string().startsWith("/sources/").optional(),
})
export const SetupCreated = z.object({ setupId: z.string() })
export const SetupDecision = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("send"),
    grantId: z.string(),
    analysisProgress: SetupAnalysisProgress.default("unknown"),
    progressUrl: z.string().startsWith("/jobs?setup=").optional(),
    questionsUrl: z.string().startsWith("/interviews/").optional(),
    schedulingFailure: SetupSchedulingFailure.nullable().default(null),
    canResume: z.boolean().default(false),
    reviewRequired: z.boolean().default(false),
    reviewUrl: z.string().startsWith("/sources/").optional(),
    purpose: PreparationReview.shape.purpose,
    terminal: z.literal("verified-analysis").optional(),
  }),
  z.object({ decision: z.literal("revise") }),
  z.object({ decision: z.literal("cancel") }),
])
export const SetupReviewResponse = z.union([SetupReview, SetupDecision])
export type SavedSetupDecision = Extract<z.infer<typeof SetupDecision>, { decision: "send" }>
/** A new setup is only a provider and model: it always covers the whole extraction. */
export type SetupSelection = {
  readonly provider: z.infer<typeof Provider>
  readonly model: string
}
