import { Provider } from "@reading-studio/contracts/provider"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  authorizeSource,
  defaultSettings,
  LocalSubscriptionAdapter,
  ProviderAdapter,
  ProviderRunner,
} from "../src/index.ts"
import { exclusivePolicyFixture } from "./exclusive-policy-fixture.ts"

const fixtures: ReturnType<typeof exclusivePolicyFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const request = {
  model: "fixture-model",
  settings: defaultSettings,
  prompt: "Synthetic isolated policy fixture",
  schema: z.toJSONSchema(z.strictObject({ answer: z.string() })),
  signal: new AbortController().signal,
}
const stages = ["analysis", "synthesis", "questions", "brief", "evidence"] as const
const now = "2026-10-25T12:00:00Z"
const expiresAt = "2026-10-25T12:01:00Z"

it.each(
  Provider.options
    .filter((provider) => provider !== "chatgpt-subscription" && provider !== "openai")
    .flatMap((provider) => stages.map((stage) => ({ provider, stage }))),
)(
  "blocks historical $provider/$stage even with an injected adapter and preserves its records",
  async ({ provider, stage }) => {
    // Given
    const fixture = exclusivePolicyFixture(provider, stage)
    fixtures.push(fixture)
    const dispatch = vi.fn(async () => ({
      kind: "output" as const,
      text: '{"answer":"synthetic"}',
      usage: { kind: "unknown" as const },
    }))
    const runner = new ProviderRunner({
      ...fixture.authority,
      clock: () => new Date(now),
      adapters: { [provider]: { measure: async () => 100, dispatch } },
    })
    const job = fixture.storage.execution.claimNextJob({
      token: "exclusive-worker",
      now,
      expiresAt,
    })
    if (job?.state !== "running") throw new TypeError("Expected synthetic claim")
    // When
    const result = await runner.execute(job, {
      schema: z.strictObject({ answer: z.string() }),
      instruction: "Return the synthetic answer",
    })
    // Then
    expect(result).toMatchObject({
      state: "failed",
      error: { code: "route-re-review-required", retryable: false },
    })
    expect(dispatch).not.toHaveBeenCalled()
    expect(fixture.storage.counts().attempts).toBe(0)
    expect(fixture.storage.sources.getSetup(fixture.setup.id)).toEqual(fixture.setup)
    expect(fixture.storage.sources.getGrant(fixture.grant.id)).toEqual(fixture.grant)
  },
)

it("keeps unclaimable OpenAI history readable but refuses it for new source authority", () => {
  // Given
  const fixture = exclusivePolicyFixture("openai")
  fixtures.push(fixture)
  // When / Then
  expect(() => authorizeSource(fixture.authority, fixture.job)).toThrow("route-re-review-required")
  expect(fixture.storage.sources.getSetup(fixture.setup.id)).toEqual(fixture.setup)
  expect(fixture.storage.counts().attempts).toBe(0)
})

it("does not validate cached legacy inference into new success or refund its reserved attempt", async () => {
  // Given
  const fixture = exclusivePolicyFixture("openrouter")
  fixtures.push(fixture)
  const job = fixture.storage.execution.claimNextJob({
    token: "cached-worker",
    now,
    expiresAt,
  })
  if (job?.state !== "running") throw new TypeError("Expected cached claim")
  const lease = {
    jobId: job.id,
    token: job.lease.token,
    fence: job.lease.fence,
    now,
  }
  const reserved = fixture.storage.execution.reserveAttempt({
    ...lease,
    attemptId: "legacy-response",
    preparedAt: now,
  })
  if (reserved.kind !== "prepared") throw new TypeError("Expected old reservation")
  fixture.storage.execution.markAttemptDispatching({
    ...lease,
    attemptId: reserved.attempt.id,
    dispatchedAt: now,
  })
  const response = new TextEncoder().encode(
    JSON.stringify({
      kind: "output",
      text: '{"answer":"old synthetic response"}',
      usage: { kind: "known", inputTokens: 2, outputTokens: 1 },
    }),
  )
  fixture.storage.execution.recordAttemptReceipt({
    ...lease,
    attemptId: reserved.attempt.id,
    receivedAt: now,
    responseBody: response,
    usage: { kind: "known", inputTokens: 2, outputTokens: 1 },
  })
  const dispatch = vi.fn(async () => ({
    kind: "output" as const,
    text: '{"answer":"new"}',
    usage: { kind: "unknown" as const },
  }))
  const runner = new ProviderRunner({
    ...fixture.authority,
    clock: () => new Date(now),
    adapters: { openrouter: { measure: async () => 100, dispatch } },
  })
  // When
  const result = await runner.execute(job, {
    schema: z.strictObject({ answer: z.string() }),
    instruction: "Synthetic cached validation",
  })
  // Then
  expect(result).toMatchObject({ state: "failed", error: { code: "route-re-review-required" } })
  expect(dispatch).not.toHaveBeenCalled()
  expect(fixture.storage.execution.getRun(job.runId)?.reservedCalls).toBe(1)
  expect(fixture.storage.execution.getAttemptReceipt(reserved.attempt.id)).toEqual(response)
  expect(fixture.storage.execution.listAttempts(job.runId)[0]?.state).toBe("response-received")
})

it("blocks legacy ChatGPT work before it is implicitly treated as reviewed for the new policy", async () => {
  // Given
  const fixture = exclusivePolicyFixture("chatgpt-subscription")
  fixtures.push(fixture)
  const refresh = vi.spyOn(fixture.storage.subscriptionLogin, "refresh")
  const dispatch = vi.fn(async () => ({
    kind: "output" as const,
    text: '{"answer":"synthetic"}',
    usage: { kind: "unknown" as const },
  }))
  const runner = new ProviderRunner({
    ...fixture.authority,
    clock: () => new Date(now),
    adapters: { "chatgpt-subscription": { measure: async () => 100, dispatch } },
  })
  const job = fixture.storage.execution.claimNextJob({
    token: "legacy-worker",
    now,
    expiresAt,
  })
  if (job?.state !== "running") throw new TypeError("Expected legacy claim")
  // When
  const result = await runner.execute(job, {
    schema: z.strictObject({ answer: z.string() }),
    instruction: "Synthetic legacy output",
  })
  // Then
  expect(result).toMatchObject({ state: "failed", error: { code: "route-re-review-required" } })
  expect(refresh).not.toHaveBeenCalled()
  expect(dispatch).not.toHaveBeenCalled()
  expect(fixture.storage.counts().attempts).toBe(0)
})

it.each(["anthropic", "openrouter", "codex"] as const)(
  "blocks direct %s inference even with a configured credential or legacy connection",
  async (provider) => {
    // Given
    const fixture = exclusivePolicyFixture(provider)
    fixtures.push(fixture)
    const connection = fixture.storage.providerConnections.codex("owner-1", "installation-1")
    const models = vi
      .spyOn(connection, "models")
      .mockResolvedValue([{ provider: "codex", model: "fixture-model", label: "Synthetic legacy" }])
    const open = vi
      .spyOn(connection, "open")
      .mockRejectedValue(new TypeError("Legacy process must not open"))
    const network = vi.fn(async () => {
      throw new TypeError("External network forbidden")
    })
    vi.stubGlobal("fetch", network)
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "synthetic-only",
      ...(provider === "codex" ? { codex: connection } : {}),
    })
    // When / Then
    await expect(
      adapter.dispatch({
        ...request,
        model: provider === "anthropic" ? "claude-sonnet-4-6" : request.model,
      }),
    ).rejects.toMatchObject({ code: "route-re-review-required" })
    expect(network).not.toHaveBeenCalled()
    expect(models).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  },
)

it("blocks direct Grok inference before opening or refreshing a managed session", async () => {
  // Given
  const fixture = exclusivePolicyFixture("grok-subscription")
  fixtures.push(fixture)
  const session = vi
    .spyOn(fixture.storage.grokSubscriptionLogin, "withSession")
    .mockRejectedValue(new TypeError("Unapproved session must not open"))
  // When / Then
  await expect(
    new LocalSubscriptionAdapter(fixture.authority, fixture.job).dispatch(request),
  ).rejects.toMatchObject({ code: "route-re-review-required" })
  expect(session).not.toHaveBeenCalled()
})

it("requires explicit re-review before a direct legacy ChatGPT adapter opens a session", async () => {
  // Given
  const fixture = exclusivePolicyFixture("chatgpt-subscription")
  fixtures.push(fixture)
  const session = vi
    .spyOn(fixture.storage.subscriptionLogin, "withSession")
    .mockRejectedValue(new TypeError("Unreviewed session must not open"))
  // When / Then
  await expect(
    new LocalSubscriptionAdapter(fixture.authority, fixture.job).dispatch(request),
  ).rejects.toMatchObject({ code: "route-re-review-required" })
  expect(session).not.toHaveBeenCalled()
})
