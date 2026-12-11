import { ProviderRunner } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { managedProviderFixture, providerStage } from "./managed-provider-fixture.ts"

const fixtures: Awaited<ReturnType<typeof managedProviderFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function fixture() {
  const result = await managedProviderFixture()
  fixtures.push(result)
  return { ...result, job: result.claim() }
}

it("refuses an installation mismatch before reserving or sending", async () => {
  // Given
  const flow = await fixture()
  const runner = new ProviderRunner({
    ...flow.authority,
    installationId: "another-installation",
    adapters: {},
  })
  // When
  const result = await runner.execute(flow.job, providerStage)
  // Then
  expect(result).toMatchObject({ state: "failed", error: { code: "unauthorized" } })
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toEqual([])
  expect(await flow.requests()).toHaveLength(0)
})

it("repairs malformed managed output through exactly two persisted dispatched attempts", async () => {
  // Given
  const flow = await fixture()
  await flow.respond("not-json", { answer: "ok" })
  // When
  const result = await flow.runner.execute(flow.job, providerStage)
  // Then
  expect(result.state).toBe("completed")
  expect(result.usage).toEqual({ kind: "known", inputTokens: 16, outputTokens: 8 })
  expect(await flow.requests()).toHaveLength(2)
  expect(
    flow.storage.execution.listAttempts(flow.job.runId).map((attempt) => attempt.state),
  ).toEqual(["response-received", "response-received"])
  expect(flow.storage.execution.getRun(flow.job.runId)?.reservedCalls).toBe(2)
})

it("stops repeated malformed managed output at the persisted repair budget", async () => {
  // Given
  const flow = await fixture()
  await flow.respond({}, {})
  // When
  const result = await flow.runner.execute(flow.job, providerStage)
  // Then
  expect(result).toMatchObject({
    state: "failed",
    error: { code: "malformed-output", retryable: false },
  })
  expect(await flow.requests()).toHaveLength(2)
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toHaveLength(2)
})

it("pauses a disconnected accepted managed request without hidden retry", async () => {
  // Given
  const flow = await fixture()
  await flow.respond({ fixtureTransport: "disconnect" })
  // When
  const result = await flow.runner.execute(flow.job, providerStage)
  // Then
  expect(result).toMatchObject({
    state: "paused",
    reason: "outcome_unknown",
    usage: { kind: "unknown" },
  })
  expect(await flow.requests()).toHaveLength(1)
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toMatchObject([
    { state: "outcome_unknown", resolution: "awaiting-owner" },
  ])
})

it("pauses after a native rate limit without replaying or switching providers", async () => {
  // Given
  const flow = await fixture()
  await flow.respond({ fixtureTransport: "rate-limited" })
  const failed = await flow.runner.execute(flow.job, providerStage)
  expect(failed).toMatchObject({ state: "paused", reason: "owner" })
  expect(flow.storage.execution.providerPause(flow.job.id)).toMatchObject({
    code: "rate-limited",
    trace_id: expect.any(String),
  })
  expect(await flow.requests()).toHaveLength(1)
  // When / Then
  expect(() => flow.storage.execution.retryProviderJob(flow.job.id)).toThrow()
  expect(
    flow.storage.execution.claimNextJob({
      token: "retry",
      now: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 120000).toISOString(),
    }),
  ).toBeNull()
  expect(await flow.requests()).toHaveLength(1)
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toHaveLength(1)
  expect(() => flow.storage.execution.retryProviderJob(flow.job.id)).toThrow()
})

it("retains usage but prevents completion when cancelled after a managed response", async () => {
  // Given
  const flow = await fixture()
  await flow.respond({ answer: "ok" })
  const dispatch = flow.adapter.dispatch.bind(flow.adapter)
  vi.spyOn(flow.adapter, "dispatch").mockImplementation(async (request) => {
    const receipt = await dispatch(request)
    flow.storage.execution.requestCancellation({ jobId: flow.job.id })
    return receipt
  })
  // When
  const result = await flow.runner.execute(flow.job, providerStage)
  // Then
  expect(result).toMatchObject({
    state: "cancelled",
    usage: { kind: "known", inputTokens: 8, outputTokens: 4 },
  })
  expect(await flow.requests()).toHaveLength(1)
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toMatchObject([
    { state: "response-received" },
  ])
})

it("persists a missing adapter error without a dispatched attempt", async () => {
  // Given
  const flow = await fixture()
  const runner = new ProviderRunner({ ...flow.authority, adapters: {} })
  // When
  const result = await runner.execute(flow.job, providerStage)
  // Then
  expect(result).toMatchObject({ state: "paused", reason: "owner" })
  expect(flow.storage.execution.providerPause(flow.job.id)).toMatchObject({
    code: "missing-credentials",
    trace_id: expect.any(String),
  })
  expect(flow.storage.execution.listAttempts(flow.job.runId)).toEqual([])
  expect(await flow.requests()).toHaveLength(0)
})
