import { expect, it } from "vitest"
import { AnalysisCacheInput, analysisCacheKey } from "../src/lineage.ts"

it("keeps historical cache inputs readable while separating explicit execution-policy re-review", () => {
  // Given
  const historical = AnalysisCacheInput.parse({
    editionHash: "a".repeat(64),
    normalizationRevisionId: "normalization-1",
    scope: {
      kind: "whole-document",
      selected: [{ resourcePath: "book.txt", blockIds: ["block-1"] }],
      exclusions: [],
    },
    provider: "chatgpt-subscription",
    model: "synthetic-model",
    destination: {
      provider: "chatgpt-subscription",
      accountId: "synthetic-account",
      workspaceId: null,
      installationId: "installation-1",
      connectionRevision: 1,
      billingRoute: "subscription-provider-managed",
      executionPolicy: "tool-managed-v1",
    },
    analysisPromptVersion: "whole-book-2",
    analysisSchemaVersion: "whole-book-2",
    processing: {
      preprocessingVersion: "packed-capacity-3",
      synthesisVersion: "maps-original-check-2",
      capacityId: "synthetic-capacity",
    },
    settings: {
      temperature: 0,
      topP: 1,
      maxOutputTokens: 6000,
      seed: null,
      reasoningEffort: "default",
    },
  })
  const before = analysisCacheKey(historical)
  // When
  const reviewed = AnalysisCacheInput.parse({
    ...historical,
    processing: { ...historical.processing, inferencePolicyVersion: "local-chatgpt-exclusive-1" },
  })
  // Then
  expect(analysisCacheKey(reviewed)).not.toBe(before)
  expect(analysisCacheKey(AnalysisCacheInput.parse(historical))).toBe(before)
  expect(historical.processing?.inferencePolicyVersion).toBeUndefined()
})
