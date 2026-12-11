import { AppSummaryOutput } from "@reading-studio/contracts"
import type { CatalogKey } from "@reading-studio/contracts/i18n"
import { BookEdition, NormalizationRevision } from "@reading-studio/contracts/source"
import { SubscriptionDestination } from "@reading-studio/contracts/subscriptions"
import { z } from "zod"
import { SourceRequestError } from "../source-viewer/client.ts"

export const SummaryState = z.enum([
  "review",
  "queued",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
])
export const SummaryIndex = z.object({
  edition: BookEdition,
  normalization: NormalizationRevision,
  studies: z.array(z.object({ id: z.string() })),
  summaries: z.array(
    z.object({
      setupId: z.string(),
      studyId: z.string(),
      model: z.string(),
      state: SummaryState,
    }),
  ),
})
export type SummaryIndex = z.infer<typeof SummaryIndex>
export const SummaryView = z.object({
  edition: BookEdition,
  normalization: NormalizationRevision,
  setupId: z.string(),
  reviewBinding: z.string(),
  requestBytes: z.number().int().nonnegative(),
  setup: z.object({
    id: z.string(),
    studyId: z.string(),
    analysis: z.object({ model: z.string(), destination: SubscriptionDestination }),
  }),
  policy: z.object({
    version: z.literal("app-summary-1"),
    maxRequestBytes: z.number().int().positive(),
    maxCollectedResponseBytes: z.number().int().positive(),
    timeoutMs: z.number().int().positive(),
    maxAttempts: z.literal(1),
    providerTokens: z.literal("uncontrolled"),
    providerInternalRequests: z.literal("uncontrolled"),
    providerCost: z.literal("uncontrolled"),
  }),
  job: z
    .object({
      id: z.string(),
      state: SummaryState.exclude(["review"]),
      cancellationRequested: z.boolean(),
      reason: z.string().optional(),
      usage: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("unknown") }),
        z.object({ kind: z.literal("known"), inputTokens: z.number(), outputTokens: z.number() }),
      ]),
    })
    .nullable()
    .default(null),
  output: AppSummaryOutput.nullable().default(null),
  failure: z.string().nullable().default(null),
  attempts: z.number().int().nonnegative().default(0),
  usageReported: z.boolean().default(false),
})
export type SummaryView = z.infer<typeof SummaryView>

export function summaryErrorKey(error: unknown): CatalogKey {
  if (!(error instanceof SourceRequestError)) return "summary.error.generic"
  switch (error.code) {
    case "summary-empty-input":
      return "summary.error.empty"
    case "summary-request-limit":
      return "summary.error.large"
    case "subscription-connection-changed":
      return "summary.error.destination"
    case "unsupported-model":
      return "summary.error.model"
    case "subscription-unverified":
      return "summary.error.connection"
    case "summary-fresh-review-required":
    case "unauthorized":
      return "summary.error.changed"
    default:
      return "summary.error.generic"
  }
}
