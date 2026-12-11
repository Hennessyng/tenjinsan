import { z } from "zod"

export const APP_SUMMARY_POLICY = Object.freeze({
  version: "app-summary-1",
  maxRequestBytes: 32000,
  maxCollectedResponseBytes: 64000,
  timeoutMs: 60000,
  maxAttempts: 1,
  providerTokens: "uncontrolled",
  providerInternalRequests: "uncontrolled",
  providerCost: "uncontrolled",
} as const)

export const APP_SUMMARY_DISCLOSURE =
  "The review measures tool-input JSON, including the instructions, schema and every extracted source block. The complete thread/start + turn/start request frames must fit 32,000 UTF-8 bytes before any book text is sent; runtime framing can still refuse a reviewed request. Collected response notification payloads and the saved receipt each have a 64,000 UTF-8 byte limit. Active inference waiting is limited to 60 seconds and each approved summary to one application attempt. These are application limits, not provider token, internal-request, credit or cost caps. The provider may reject input or consume credits. No silent truncation or automatic retry. Cancel stops local waiting, not text already transmitted."

const SummaryText = z.string().trim().min(1).max(4000)
export const AppSummaryOutput = z
  .strictObject({
    summary: SummaryText,
    keyIdeas: z.array(SummaryText).min(1).max(12),
    qualifications: z.array(SummaryText).max(12),
    coverage: SummaryText,
  })
  .readonly()
export type AppSummaryOutput = z.infer<typeof AppSummaryOutput>
