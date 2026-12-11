import { expect, it, vi } from "vitest"
import { appendLegacySubscription } from "./legacy-subscription-job.ts"
import { originalSendScenarios, postSendFixture, sendFixture } from "./managed-send-fixture.ts"

it.each(
  (["grok-subscription", "claude-subscription"] as const).flatMap((provider) =>
    originalSendScenarios.map((scenario) => ({ provider, scenario })),
  ),
)(
  "refuses legacy $provider/$scenario explicitly before executing that scenario",
  async ({ provider }) => {
    const flow = await sendFixture()
    flow.session.refresh.mockClear()
    const legacyRefresh = vi
      .spyOn(flow.storage.grokSubscriptionLogin, "refresh")
      .mockRejectedValue(new TypeError("Legacy refresh forbidden"))
    const legacySession = vi
      .spyOn(flow.storage.grokSubscriptionLogin, "withSession")
      .mockRejectedValue(new TypeError("Legacy session forbidden"))
    const before = flow.storage.counts()
    const draft = await postSendFixture(flow, `/api/study-setup/${flow.normalizationId}`, {
      provider,
      model: "study-model",
    })
    expect(draft.status).toBe(409)
    expect(await draft.json()).toMatchObject({
      error: "subscription-unverified",
      transmission: "not-sent",
    })
    expect(flow.storage.counts()).toEqual(before)
    const legacy = appendLegacySubscription(flow, provider)
    const saved = await postSendFixture(
      flow,
      `/api/study-setup/${flow.normalizationId}/${legacy.setup.id}`,
      { decision: "send" },
    )
    expect(saved.status).toBe(409)
    expect(await saved.json()).toMatchObject({
      error: "route-re-review-required",
      transmission: "not-sent",
      reviewUrl: expect.any(String),
    })
    expect(await flow.invoke()).toMatchObject({
      kind: "provider",
      job: { state: "failed", error: { code: "route-re-review-required", retryable: false } },
    })
    expect(flow.storage.execution.listAttempts(legacy.job.runId)).toEqual([])
    expect(flow.storage.execution.getRun(legacy.job.runId)?.reservedCalls).toBe(0)
    expect(flow.storage.sources.getSetup(legacy.setup.id)).toEqual(legacy.setup)
    expect(flow.storage.sources.getGrant(legacy.grant.id)).toEqual(legacy.grant)
    expect(await flow.requests()).toHaveLength(0)
    expect(flow.session.refresh).not.toHaveBeenCalled()
    expect(flow.session.session).not.toHaveBeenCalled()
    expect(legacyRefresh).not.toHaveBeenCalled()
    expect(legacySession).not.toHaveBeenCalled()
    expect(flow.login).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
  },
)
