import {
  LocalSubscriptionSession,
  StudySetupRevision,
  wholeBookScope,
} from "@reading-studio/contracts"
import { defaultSettings } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { syntheticAnthropicCapacity } from "./testing/book-map-capacity.ts"
import { uploadHarness } from "./testing/upload-harness.ts"

const harnesses: Awaited<ReturnType<typeof uploadHarness>>[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const harness of harnesses.splice(0)) await harness.close()
})

it.each([true, false])(
  "requires route re-review before accepting an API draft (configured capacity: %s)",
  async (withCapacity) => {
    // Given
    const harness = await uploadHarness({
      providerAvailable: true,
      queueAnalysis: true,
      ...(withCapacity ? { bookMapCapacity: syntheticAnthropicCapacity } : {}),
    })
    harnesses.push(harness)
    const nativeFetch = fetch
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url)
      if (url.origin !== harness.origin) throw new TypeError("External network forbidden")
      return nativeFetch(input, init)
    })
    const imported = await fetch(`${harness.origin}/api/imports/upload`, {
      method: "POST",
      headers: { ...harness.headers, "content-type": "text/plain" },
      body: "Synthetic policy history.",
    })
    expect(imported.status).toBe(202)
    const revision = z
      .object({ normalizationRevisionId: z.string() })
      .parse(await imported.json()).normalizationRevisionId
    const headers = { origin: harness.origin, "content-type": "application/json" }
    const normalization = harness.sourceStorage.sources.getNormalization(revision)
    if (!normalization) throw new TypeError("Missing synthetic normalization")
    const study = harness.sourceStorage.sources.listStudiesByEdition(normalization.editionId)[0]
    if (!study) throw new TypeError("Missing synthetic study")
    const setupId = "legacy-api-draft"
    harness.sourceStorage.sources.appendSetup({
      record: StudySetupRevision.parse({
        id: setupId,
        studyId: study.id,
        editionId: normalization.editionId,
        analysis: {
          editionHash: normalization.editionHash,
          normalizationRevisionId: normalization.id,
          scope: wholeBookScope(normalization),
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          analysisPromptVersion: "analysis-1",
          analysisSchemaVersion: "analysis-1",
          settings: defaultSettings,
        },
        generation: {
          promptVersion: "generation-1",
          schemaVersion: "generation-1",
          settings: defaultSettings,
        },
      }),
      parentRevisionId: null,
    })
    const original = harness.sourceStorage.sources.getSetup(setupId)
    // When
    const response = await fetch(`${harness.origin}/api/study-setup/${revision}/${setupId}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision: "send" }),
    })
    // Then
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl: `/sources/${revision}/setup`,
    })
    expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    expect(harness.sourceStorage.sources.getSetup(setupId)).toEqual(original)
  },
)

it("refuses listed ChatGPT with unknown capacity before refresh, grant or dispatch", async () => {
  // Given
  const harness = await uploadHarness({
    providerAvailable: true,
    queueAnalysis: true,
    localSubscriptions: true,
  })
  harnesses.push(harness)
  const ownerId = harness.sourceStorage.libraryOwnerId()
  harness.sourceStorage.sources.getInstallation(ownerId) ??
    harness.sourceStorage.sources.createInstallation({
      id: "synthetic-policy-installation",
      ownerId,
    })
  const metadata = LocalSubscriptionSession.parse({
    status: "connected",
    generation: "00000000-0000-4000-8000-000000000001",
    connectionRevision: 0,
    billingRoute: "subscription-provider-managed",
    authUrl: null,
    expiresAt: null,
    catalog: "checked",
    account: {
      email: null,
      accountId: "synthetic-observation",
      planType: "fixture",
      workspaceId: null,
    },
    models: [{ model: "fixture-model", label: "Listed, not proven" }],
  })
  vi.spyOn(harness.sourceStorage.subscriptionLogin, "status").mockReturnValue(metadata)
  vi.spyOn(harness.sourceStorage.subscriptionLogin, "canDispatch").mockReturnValue(true)
  const refresh = vi
    .spyOn(harness.sourceStorage.subscriptionLogin, "refresh")
    .mockRejectedValue(new TypeError("No access probe before capacity"))
  const nativeFetch = fetch
  vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url)
    if (url.origin !== harness.origin) throw new TypeError("External network forbidden")
    return nativeFetch(input, init)
  })
  const text = "Synthetic whole-book input."
  const imported = await fetch(`${harness.origin}/api/imports/upload`, {
    method: "POST",
    headers: { ...harness.headers, "content-type": "text/plain" },
    body: text,
  })
  const revision = z
    .object({ normalizationRevisionId: z.string() })
    .parse(await imported.json()).normalizationRevisionId
  const headers = { origin: harness.origin, "content-type": "application/json" }
  const drafted = await fetch(`${harness.origin}/api/study-setup/${revision}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ provider: "chatgpt-subscription", model: "fixture-model" }),
  })
  expect(drafted.status).toBe(201)
  const setupId = z.object({ setupId: z.string() }).parse(await drafted.json()).setupId
  // When
  const response = await fetch(`${harness.origin}/api/study-setup/${revision}/${setupId}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ decision: "send" }),
  })
  // Then
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({
    error: "scope-limit",
    coverage: { reason: "capacity-unknown", transmission: "not-sent" },
  })
  const review = await fetch(`${harness.origin}/api/study-setup/${revision}/${setupId}`)
  expect(await review.json()).toMatchObject({
    preparation: {
      reason: "capacity-unknown",
      unsentRanges: [expect.objectContaining({ start: 0, end: text.length })],
    },
  })
  expect(refresh).not.toHaveBeenCalled()
  expect(harness.sourceStorage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
})
