import type { VerifiedRouteCapacity } from "@reading-studio/providers"

export const syntheticAnthropicCapacity: VerifiedRouteCapacity = {
  id: "synthetic-anthropic-byte-tokens-v1",
  evidenceScope: {
    kind: "synthetic-offline",
    measurement: "legacy-tool-input-pad-1",
    downstream: "unverified",
  },
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  destination: undefined,
  contextTokens: 100_000,
  maxOutputTokens: 6000,
  maxRequestBytes: 32000,
  evidence:
    "Synthetic test route only; each UTF-8 byte is a fixture token. Not a certificate for live Anthropic.",
  countInputTokens: (request) =>
    Buffer.byteLength(JSON.stringify([request.prompt, request.schema]), "utf8"),
}
