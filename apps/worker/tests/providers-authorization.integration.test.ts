import { Job, TransmissionGrant } from "@reading-studio/contracts"
import { afterEach, expect, it, vi } from "vitest"
import { managedProviderFixture, providerStage } from "./managed-provider-fixture.ts"

const fixtures: Awaited<ReturnType<typeof managedProviderFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
for (const scenario of [
  "provider-change",
  "superseded-setup",
  "historical-grant",
  "cancel-before-send",
  "budget-exhausted",
  "budget-policy",
] as const) {
  it(`blocks wire dispatch for ${scenario}`, async () => {
    // Given
    const fixture = await managedProviderFixture({
      maxCalls: scenario === "budget-policy" ? 65 : 1,
      maxSchemaRepairs: 1,
    })
    fixtures.push(fixture)
    const { storage } = fixture
    const claimed = fixture.claim()
    const now = new Date().toISOString()
    const setup = storage.sources.getSetup(claimed.setupRevisionId)
    if (!setup) throw new TypeError("Expected setup")
    let job = claimed
    switch (scenario) {
      case "provider-change": {
        const altered = Job.parse({ ...claimed, provider: "anthropic", model: "claude-sonnet-4-6" })
        if (altered.state !== "running") throw new TypeError("Expected running job")
        job = altered
        break
      }
      case "superseded-setup":
        storage.sources.appendSetup({
          record: { ...setup, id: "setup-new" },
          parentRevisionId: setup.id,
        })
        break
      case "historical-grant": {
        const grant = TransmissionGrant.parse({
          ...claimed.grant,
          id: "historical-grant",
          kind: "historical",
        })
        storage.sources.appendGrant(grant)
        const altered = Job.parse({ ...claimed, grant: { ...claimed.grant, id: grant.id } })
        if (altered.state !== "running") throw new TypeError("Expected running job")
        job = altered
        break
      }
      case "cancel-before-send":
        storage.execution.requestCancellation({ jobId: job.id })
        break
      case "budget-exhausted": {
        storage.execution.reserveAttempt({
          jobId: job.id,
          token: job.lease.token,
          fence: job.lease.fence,
          now,
          attemptId: "spent",
          preparedAt: now,
        })
        storage.execution.markAttemptDispatching({
          jobId: job.id,
          token: job.lease.token,
          fence: job.lease.fence,
          now,
          attemptId: "spent",
          dispatchedAt: now,
        })
        storage.execution.recordAttemptReceipt({
          jobId: job.id,
          token: job.lease.token,
          fence: job.lease.fence,
          now,
          attemptId: "spent",
          receivedAt: now,
          responseBody: new TextEncoder().encode(
            JSON.stringify({
              kind: "output",
              text: "{}",
              usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
            }),
          ),
          usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
        })
        break
      }
      case "budget-policy":
        break
      default:
        throw new TypeError(`Unhandled scenario ${scenario satisfies never}`)
    }
    // When
    const result = await fixture.runner.execute(job, providerStage)
    // Then
    expect(result.state).not.toBe("completed")
    expect(await fixture.requests()).toHaveLength(0)
    expect(storage.execution.listAttempts(job.runId)).toHaveLength(
      scenario === "budget-exhausted" ? 1 : 0,
    )
    switch (scenario) {
      case "budget-exhausted":
        expect(result).toMatchObject({ state: "paused", reason: "budget-exhausted" })
        break
      case "cancel-before-send":
        expect(result.state).toBe("cancelled")
        break
      case "budget-policy":
        expect(result).toMatchObject({
          state: "failed",
          error: { code: "budget-limit", retryable: false },
        })
        break
      case "provider-change":
      case "superseded-setup":
      case "historical-grant":
        expect(result).toMatchObject({ state: "failed", error: { code: "unauthorized" } })
        break
      default:
        throw new TypeError(`Unhandled scenario ${scenario satisfies never}`)
    }
  })
}
