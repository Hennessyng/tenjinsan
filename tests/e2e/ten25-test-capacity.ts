import type { SubscriptionDestination } from "@reading-studio/contracts"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"

export function ten25TestCapacity(
  destination: () => SubscriptionDestination,
): VerifiedRouteCapacity {
  return {
    id: "ten25-synthetic-byte-grammar-v1",
    evidenceScope: {
      kind: "synthetic-offline",
      measurement: "legacy-tool-input-pad-1",
      downstream: "unverified",
    },
    provider: "chatgpt-subscription",
    model: "study-model",
    get destination() {
      return destination()
    },
    contextTokens: 100000,
    maxOutputTokens: 6000,
    maxRequestBytes: 32000,
    evidence:
      "Test-only byte grammar and fake RPC; NOT real ChatGPT capacity/transport/semantic proof",
    countInputTokens: (request) =>
      Buffer.byteLength(JSON.stringify([request.prompt, request.schema]), "utf8"),
  }
}
