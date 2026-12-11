import type { StudySetupRevision } from "@reading-studio/contracts"
import { ProviderError, requireInferenceReview } from "@reading-studio/providers"
import { setupReviewUrl } from "./setup-review-url.ts"

export function jobReviewUrl(setup: StudySetupRevision): string | null {
  try {
    requireInferenceReview(setup)
    return null
  } catch (error) {
    if (!(error instanceof ProviderError) || error.code !== "route-re-review-required") throw error
    return setupReviewUrl(setup)
  }
}
