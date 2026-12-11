import { rmSync } from "node:fs"
import { ProviderAdapter, ProviderRunner } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { seedActiveJob } from "./fixtures.ts"
import { providerStage } from "./managed-provider-fixture.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(["openrouter", "anthropic"] as const)(
  "refuses obsolete %s execution before a timeout, reservation or retry can occur",
  async (provider) => {
    // Given
    const fixture = seedActiveJob({
      provider,
      model: provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-4.1-mini",
    })
    const network = vi.fn(async () => {
      throw new TypeError("External network forbidden")
    })
    vi.stubGlobal("fetch", network)
    const adapter = new ProviderAdapter({ provider, apiKey: "synthetic-only", timeoutMs: 100 })
    const dispatch = vi.spyOn(adapter, "dispatch")
    const measure = vi.spyOn(adapter, "measure")
    const refresh = vi.spyOn(fixture.storage.subscriptionLogin, "refresh")
    const grokSession = vi.spyOn(fixture.storage.grokSubscriptionLogin, "withSession")
    const runner = new ProviderRunner({
      storage: fixture.storage,
      ownerId: "owner-1",
      installationId: "installation-1",
      clock: () => new Date(),
      adapters: { [provider]: adapter },
    })
    const job = fixture.storage.execution.claimNextJob({
      token: "legacy-route",
      now: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120000).toISOString(),
    })
    if (job?.state !== "running") throw new TypeError("Expected legacy fixture claim")
    try {
      // When
      const result = await runner.execute(job, providerStage)
      // Then
      expect(result).toMatchObject({
        state: "failed",
        error: { code: "route-re-review-required", retryable: false },
      })
      expect(fixture.storage.execution.listAttempts(job.runId)).toHaveLength(0)
      expect(fixture.storage.execution.getRun(job.runId)?.reservedCalls).toBe(0)
      expect(() => fixture.storage.execution.retryProviderJob(job.id)).toThrow()
      expect(network).not.toHaveBeenCalled()
      expect(dispatch).not.toHaveBeenCalled()
      expect(measure).not.toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
      expect(grokSession).not.toHaveBeenCalled()
    } finally {
      fixture.storage.close()
      rmSync(fixture.directory, { recursive: true, force: true })
    }
  },
)
