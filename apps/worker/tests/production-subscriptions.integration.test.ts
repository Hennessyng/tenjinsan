import { SubscriptionProvider } from "@reading-studio/contracts"
import { LocalSubscriptionAdapter, ProviderError } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { WorkerRuntime } from "../src/runtime.ts"
import { appendLegacySubscription } from "./legacy-subscription-job.ts"
import { runManagedProduction } from "./managed-startup-fixture.ts"
import { type ManagedWorkflow, managedWorkflowFixture } from "./managed-workflow-fixture.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function fixture() {
  const flow = await managedWorkflowFixture()
  resources.push(flow)
  return flow
}

it.each(
  SubscriptionProvider.options.flatMap((provider) =>
    [false, true].map((disconnected) => ({ provider, disconnected })),
  ),
)(
  "settles production $provider (disconnected=$disconnected) without replay or a stale lease",
  async ({ provider, disconnected }) => {
    // Given
    const flow = await fixture()
    const legacy =
      provider === "chatgpt-subscription" ? null : appendLegacySubscription(flow, provider)
    const job = legacy?.job ?? flow.storage.execution.listSetupJobs(flow.setupId)[0]
    if (!job) throw new TypeError("Missing subscription fixture job")
    if (disconnected)
      flow.storage.subscriptionConnections.disconnect(flow.authority().installationId, provider)
    // When
    const session = await runManagedProduction(flow, {
      capacity: flow.capacity,
      configure: (_storage, connected) => connected.canDispatch.mockReturnValue(false),
    })
    // Then
    const stored = flow.storage.execution.getJob(job.id)
    if (legacy) {
      expect(stored).toMatchObject({
        state: "failed",
        error: { code: "route-re-review-required", retryable: false },
      })
      expect(flow.storage.sources.getSetup(legacy.setup.id)).toEqual(legacy.setup)
      expect(flow.storage.sources.getGrant(legacy.grant.id)).toEqual(legacy.grant)
      expect(flow.storage.execution.getRun(job.runId)).toMatchObject({
        state: "running",
        reservedCalls: 0,
      })
      expect(session.refresh).not.toHaveBeenCalled()
    } else {
      expect(stored).toMatchObject({ state: "paused", reason: "owner" })
      expect(flow.storage.execution.providerPause(job.id)?.code).toBe(
        disconnected ? "subscription-connection-changed" : "subscription-unverified",
      )
      expect(flow.storage.execution.getRun(job.runId)).toMatchObject({
        state: "paused",
        reservedCalls: 0,
      })
    }
    expect(stored).not.toHaveProperty("lease")
    expect(flow.storage.execution.listAttempts(job.runId)).toEqual([])
    expect(
      flow.storage.execution.claimNextJob({
        token: "no-replay",
        now: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      }),
    ).toBeNull()
    expect(session.session).not.toHaveBeenCalled()
    expect(session.connect).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
    expect(await flow.requests()).toHaveLength(0)
  },
)

it.each([new TypeError("Synthetic stage fault"), new ProviderError("unauthorized")])(
  "does not swallow unrelated stage-resolution failure: %s",
  async (error) => {
    // Given
    const flow = await fixture()
    const job = flow.storage.execution.listSetupJobs(flow.setupId)[0]
    if (!job) throw new TypeError("Missing managed fixture job")
    const worker = new WorkerRuntime({
      storage: flow.storage,
      clock: () => new Date(),
      leaseDurationMs: 120000,
      tokenFactory: () => "lease",
      attemptIdFactory: () => "never-reserve",
      resolveStage: () => {
        throw error
      },
    })
    // When / Then
    await expect(worker.runNext()).rejects.toBe(error)
    expect(flow.storage.execution.providerPause(job.id)).toBeNull()
    expect(flow.storage.execution.listAttempts(job.runId)).toEqual([])
    expect(flow.network).not.toHaveBeenCalled()
    expect(await flow.requests()).toHaveLength(0)
  },
)

it("refreshes reviewed managed work before stage resolution and pauses changed identity", async () => {
  // Given
  const flow = await fixture()
  const job = flow.storage.execution.listSetupJobs(flow.setupId)[0]
  if (!job || !flow.metadata.account) throw new TypeError("Missing managed identity fixture")
  const changed = {
    ...flow.metadata,
    account: { ...flow.metadata.account, accountId: "synthetic-other" },
  }
  // When
  const session = await runManagedProduction(flow, {
    capacity: flow.capacity,
    configure: (_storage, connected) =>
      connected.refresh.mockImplementation(async () => {
        connected.status.mockReturnValue(changed)
        return changed
      }),
  })
  // Then
  expect(session.refresh).toHaveBeenCalledTimes(1)
  expect(session.status(flow.authority().installationId).account?.accountId).toBe("synthetic-other")
  expect(flow.storage.execution.providerPause(job.id)?.code).toBe("subscription-connection-changed")
  expect(flow.storage.execution.getJob(job.id)).toMatchObject({ state: "paused", reason: "owner" })
  expect(flow.storage.execution.getJob(job.id)).not.toHaveProperty("lease")
  expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(0)
  expect(flow.storage.execution.listAttempts(job.runId)).toEqual([])
  expect(session.session).not.toHaveBeenCalled()
  expect(session.connect).not.toHaveBeenCalled()
  expect(flow.network).not.toHaveBeenCalled()
  expect(await flow.requests()).toHaveLength(0)
})

it.each(["disconnect", "cancel-after-receipt"] as const)(
  "preserves accepted managed work accounting for %s without replay",
  async (scenario) => {
    // Given
    const flow = await fixture()
    const job = flow.storage.execution.listSetupJobs(flow.setupId)[0]
    if (!job) throw new TypeError("Missing queued managed job")
    await flow.respond(scenario === "disconnect" ? { fixtureTransport: "disconnect" } : {})
    const dispatch = LocalSubscriptionAdapter.prototype.dispatch
    // When
    const session = await runManagedProduction(flow, {
      capacity: flow.capacity,
      configure: (storage) => {
        if (scenario === "cancel-after-receipt")
          vi.spyOn(LocalSubscriptionAdapter.prototype, "dispatch").mockImplementation(
            async function (this: LocalSubscriptionAdapter, request) {
              const receipt = await dispatch.call(this, request)
              storage.execution.requestCancellation({ jobId: job.id })
              return receipt
            },
          )
      },
    })
    // Then
    expect(flow.storage.execution.getJob(job.id)).toMatchObject(
      scenario === "disconnect"
        ? { state: "paused", reason: "outcome_unknown", usage: { kind: "unknown" } }
        : { state: "cancelled", usage: { kind: "known", inputTokens: 8, outputTokens: 4 } },
    )
    expect(flow.storage.execution.listAttempts(job.runId)).toMatchObject(
      scenario === "disconnect"
        ? [{ state: "outcome_unknown", resolution: "awaiting-owner", usage: { kind: "unknown" } }]
        : [{ state: "response-received" }],
    )
    expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(1)
    expect(session.connect).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
    expect(await flow.requests()).toHaveLength(1)
    expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
    expect(
      flow.storage.execution.claimNextJob({
        token: "no-replay",
        now: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 120000).toISOString(),
      }),
    ).toBeNull()
  },
)
