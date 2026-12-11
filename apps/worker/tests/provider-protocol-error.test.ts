import { afterEach, expect, it, vi } from "vitest"
import { managedProviderFixture, providerStage } from "./managed-provider-fixture.ts"

const resources: Awaited<ReturnType<typeof managedProviderFixture>>[] = []
afterEach(async () => {
  for (const fixture of resources.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(["unsupported-phase", "bad-request"] as const)(
  "records native %s once without schema repair, replay or raw diagnostic reflection",
  async (fault) => {
    // Given
    const fixture = await managedProviderFixture({ maxCalls: 3, maxSchemaRepairs: 1 })
    resources.push(fixture)
    const job = fixture.claim()
    await fixture.respond({ fixtureTransport: fault })
    // When
    const result = await fixture.runner.execute(job, providerStage)
    // Then
    if (fault === "unsupported-phase")
      expect(result).toMatchObject({
        state: "failed",
        error: { code: "protocol-error", retryable: false },
      })
    else {
      expect(result).toMatchObject({ state: "paused", reason: "owner" })
      expect(fixture.storage.execution.providerPause(job.id)?.code).toBe("rejected")
    }
    expect(result.usage).toEqual({ kind: "known", inputTokens: 10, outputTokens: 20 })
    expect(await fixture.requests()).toHaveLength(1)
    const attempts = fixture.storage.execution.listAttempts(job.runId)
    expect(attempts).toMatchObject([{ state: "response-received" }])
    const receipt = attempts[0] && fixture.storage.execution.getAttemptReceipt(attempts[0].id)
    if (!receipt) throw new TypeError("Missing native error receipt")
    const text = new TextDecoder().decode(receipt)
    expect(JSON.parse(text)).toMatchObject({
      kind: "error",
      outputFormat: "native-json-schema",
      diagnostic: fault === "unsupported-phase" ? "unsupported-message-phase" : "request-rejected",
    })
    expect(text).not.toContain("PRIVATE_")
    expect(fixture.storage.execution.getRun(job.runId)?.reservedCalls).toBe(1)
    expect(() => fixture.storage.execution.retryProviderJob(job.id)).toThrow()
    expect(fetch).not.toHaveBeenCalled()
  },
)
