import { ProviderError } from "@reading-studio/providers"

const preparationRefusals = [
  "route-re-review-required",
  "subscription-unverified",
  "subscription-connection-changed",
  "capacity-unknown",
  "capacity-limit",
] as const

export function isStagePreparationRefusal(error: unknown): error is ProviderError {
  return error instanceof ProviderError && preparationRefusals.some((code) => code === error.code)
}
