import { SubscriptionProvider } from "@reading-studio/contracts"
import { ProviderAdapter, ProviderRunner } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { appendLegacySubscription } from "./legacy-subscription-job.ts"
import { type ManagedWorkflow, managedWorkflowFixture } from "./managed-workflow-fixture.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(SubscriptionProvider.options)(
  "blocks %s even with an explicitly supplied API key",
  async (provider) => {
    // Given
    const network = vi.fn(async () => {
      throw new TypeError("External network forbidden")
    })
    vi.stubGlobal("fetch", network)
    const request = {
      model: "fixture-model",
      prompt: "synthetic",
      schema: { type: "object" },
      settings: {
        temperature: 0,
        topP: 1,
        seed: null,
        reasoningEffort: "default",
        maxOutputTokens: 128,
      } as const,
      signal: new AbortController().signal,
    }
    // When / Then
    await expect(async () =>
      new ProviderAdapter({ provider, apiKey: "synthetic-key" }).dispatch(request),
    ).rejects.toMatchObject({ code: "subscription-unverified" })
    expect(network).not.toHaveBeenCalled()
  },
)

it.each(SubscriptionProvider.options)(
  "requires re-review of legacy %s before reservation even with an injected worker adapter",
  async (provider) => {
    // Given
    const flow = await managedWorkflowFixture()
    resources.push(flow)
    const { storage } = flow
    const legacy = appendLegacySubscription(flow, provider)
    flow.session.refresh.mockClear()
    const now = new Date().toISOString()
    const job = storage.execution.claimNextJob({
      token: "lease",
      now,
      expiresAt: new Date(Date.now() + 120000).toISOString(),
    })
    if (job?.state !== "running") throw new TypeError("Expected running fixture")
    const dispatch = vi.fn(async () => ({
      kind: "output" as const,
      text: '{"answer":"ok"}',
      usage: { kind: "known" as const, inputTokens: 1, outputTokens: 1 },
    }))
    const measure = vi.fn(async () => 100)
    const runner = new ProviderRunner({
      ...flow.authority(),
      clock: () => new Date(now),
      adapters: { [provider]: { dispatch, measure } },
    })
    // When
    const result = await runner.execute(job, {
      schema: z.object({ answer: z.string() }),
      instruction: "synthetic",
    })
    // Then
    expect(result).toMatchObject({
      state: "failed",
      error: { code: "route-re-review-required", retryable: false },
    })
    expect(storage.execution.providerPause(job.id)).toBeNull()
    expect(storage.sources.getSetup(legacy.setup.id)).toEqual(legacy.setup)
    expect(storage.sources.getGrant(legacy.grant.id)).toEqual(legacy.grant)
    expect(storage.execution.listAttempts(job.runId)).toHaveLength(0)
    expect(dispatch).not.toHaveBeenCalled()
    expect(measure).not.toHaveBeenCalled()
    expect(flow.session.refresh).not.toHaveBeenCalled()
    expect(flow.session.session).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
    expect(await flow.requests()).toHaveLength(0)
  },
)
