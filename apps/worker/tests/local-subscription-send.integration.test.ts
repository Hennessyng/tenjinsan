import { setupAnalysisProgress } from "@reading-studio/server/study-setup-send"
import { expect, it } from "vitest"
import { changeSession, postSendFixture, sendFixture, waitForHeld } from "./managed-send-fixture.ts"
import { chapterOutput } from "./managed-workflow-outputs.ts"
import { preparedQuestions } from "./managed-workflow-steps.ts"

it("handles success Send through managed ChatGPT with verified analysis and durable questions", async () => {
  // Given
  const flow = await sendFixture()
  expect(flow.sent.status).toBe(200)
  expect(await flow.sent.json()).toMatchObject({ analysisProgress: "queued" })
  expect(flow.storage.counts()).toMatchObject({ jobs: 1, attempts: 0 })
  // When
  await preparedQuestions(flow)
  // Then
  const analysis = flow.analysis()
  const setup = flow.storage.sources.getSetup(flow.setupId)
  if (!setup) throw new TypeError("Missing reviewed setup")
  expect(analysis.status).toBe("successful")
  expect(analysis.claims).toHaveLength(1)
  const normalization = flow.storage.sources.getNormalization(flow.normalizationId)
  if (!normalization) throw new TypeError("Missing synthetic normalization")
  expect(analysis.claims[0]?.sources[0]?.resourcePath).toBe(normalization.resources[0]?.path)
  expect(setupAnalysisProgress(flow.storage, setup, flow.grantId)).toBe("questions-ready")
  expect(
    await (
      await flow.app.request(`http://127.0.0.1:8787/api/revision-page/${flow.studyId}`)
    ).json(),
  ).toMatchObject({ available: true })
  expect(flow.storage.counts().attempts).toBe(7)
  await flow.reopen()
  expect(flow.storage.workflow.getAnalysis(analysis.id)?.status).toBe("successful")
  expect(await flow.requests()).toHaveLength(7)
  expect(
    (await flow.requests()).every(
      (request) => !JSON.stringify(request).includes("WITHHELD_FIXTURE_PASSAGE"),
    ),
  ).toBe(true)
  expect(flow.network).not.toHaveBeenCalled()
  expect(flow.login).not.toHaveBeenCalled()
})

it.each([
  "malformed",
  "incomplete",
  "revoked-inflight",
  "fallback",
  "bad-request",
  "cancel-inflight",
] as const)(
  "handles %s through managed ChatGPT without completing or replaying unapproved output",
  async (scenario) => {
    // Given
    const flow = await sendFixture(scenario)
    expect(flow.sent.status).toBe(200)
    expect(flow.storage.counts()).toMatchObject({ jobs: 1, attempts: 0 })
    const partial = flow.analysis()
    const source =
      scenario === "malformed"
        ? ["invalid", "invalid"]
        : [
            {
              ...chapterOutput(flow),
              fixtureTransport:
                scenario === "fallback"
                  ? "model-fallback"
                  : scenario === "revoked-inflight" || scenario === "cancel-inflight"
                    ? "hold-after-item"
                    : scenario,
            },
          ]
    // When
    const running = flow.invoke(...source)
    if (scenario === "revoked-inflight" || scenario === "cancel-inflight") {
      await waitForHeld(flow)
      if (scenario === "revoked-inflight")
        await flow.session.disconnect(flow.authority().installationId)
      else {
        const job = flow.storage.execution.listSetupJobs(flow.setupId)[0]
        if (!job) throw new TypeError("Missing inflight job")
        flow.storage.execution.requestCancellation({ jobId: job.id })
      }
    }
    const result = await running
    // Then
    if (result.kind !== "provider") throw new TypeError("Missing failed/paused provider stage")
    switch (scenario) {
      case "malformed":
        expect(result.job).toMatchObject({
          state: "failed",
          error: { code: "malformed-output", retryable: false },
        })
        break
      case "incomplete":
      case "revoked-inflight":
        expect(result.job).toMatchObject({
          state: "paused",
          reason: "outcome_unknown",
          usage: { kind: "unknown" },
        })
        break
      case "cancel-inflight":
        expect(result.job).toMatchObject({ state: "cancelled", usage: { kind: "unknown" } })
        break
      case "fallback":
      case "bad-request":
        expect(result.job).toMatchObject({ state: "paused", reason: "owner" })
        expect(flow.storage.execution.providerPause(result.job.id)?.code).toBe(
          scenario === "fallback" ? "subscription-unverified" : "rejected",
        )
        break
      default:
        throw new TypeError(`Unknown scenario ${scenario satisfies never}`)
    }
    expect(flow.storage.workflow.getAnalysis(partial.id)?.status).toBe("partial")
    const setup = flow.storage.sources.getSetup(flow.setupId)
    if (!setup) throw new TypeError("Missing fixture setup")
    expect(setupAnalysisProgress(flow.storage, setup, flow.grantId)).toBe("attention")
    const attempts = flow.storage.execution.listAttempts(result.job.runId)
    expect(attempts).toHaveLength(scenario === "malformed" ? 2 : 1)
    expect(flow.storage.execution.getRun(result.job.runId)?.reservedCalls).toBe(attempts.length)
    if (scenario === "bad-request") {
      const receipt = attempts[0] && flow.storage.execution.getAttemptReceipt(attempts[0].id)
      if (!receipt) throw new TypeError("Missing rejected receipt")
      const text = new TextDecoder().decode(receipt)
      expect(JSON.parse(text)).toMatchObject({
        kind: "error",
        code: "rejected",
        diagnostic: "request-rejected",
      })
      expect(text).not.toContain("PRIVATE_DIAGNOSTIC_SENTINEL")
    }
    if (
      scenario === "incomplete" ||
      scenario === "revoked-inflight" ||
      scenario === "cancel-inflight"
    )
      expect(attempts).toMatchObject([
        {
          state: "outcome_unknown",
          usage: { kind: "unknown" },
          resolution: scenario === "cancel-inflight" ? "stop-approved" : "awaiting-owner",
        },
      ])
    const calls = scenario === "fallback" ? 0 : attempts.length
    expect(await flow.requests()).toHaveLength(calls)
    expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
    expect(() => flow.storage.execution.retryProviderJob(result.job.id)).toThrow()
    await flow.reopen()
    expect((await flow.invoke()).kind).toBe("idle")
    expect(await flow.requests()).toHaveLength(calls)
    expect(flow.network).not.toHaveBeenCalled()
    expect(flow.login).not.toHaveBeenCalled()
  },
)

it.each(["revoked", "custom-config", "model-before-send", "access-before-send"] as const)(
  "refuses %s before granting, reserving or opening an inference session",
  async (scenario) => {
    const flow = await sendFixture(scenario)
    expect(flow.sent.status).toBe(409)
    expect(await flow.sent.json()).toMatchObject({
      transmission: "not-sent",
      error:
        scenario === "model-before-send" ? "unsupported-model" : "subscription-connection-changed",
    })
    expect(flow.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    if (scenario === "custom-config") {
      const before = flow.storage.counts()
      const draft = await postSendFixture(flow, `/api/study-setup/${flow.normalizationId}`, {
        provider: "chatgpt-subscription",
        model: "study-model",
      })
      expect(draft.status).toBe(409)
      expect(await draft.json()).toMatchObject({
        error: "subscription-unverified",
        transmission: "not-sent",
      })
      expect(flow.storage.counts()).toEqual(before)
    }
    expect(await flow.requests()).toHaveLength(0)
    expect(flow.session.session).not.toHaveBeenCalled()
    expect(flow.login).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
  },
)

it.each(["model-before-worker", "access-before-worker"] as const)(
  "halts %s before any reservation or turn",
  async (scenario) => {
    const flow = await sendFixture(scenario)
    expect(flow.sent.status).toBe(200)
    changeSession(
      {
        storage: flow.storage,
        session: flow.session,
        metadata: flow.metadata,
        installationId: flow.authority().installationId,
      },
      scenario === "model-before-worker" ? "model" : "access",
    )
    expect(await flow.invoke()).toMatchObject({
      kind: "provider",
      job: { state: "paused", reason: "owner" },
    })
    const job = flow.storage.execution.listSetupJobs(flow.setupId)[0]
    if (!job) throw new TypeError("Missing prepared job")
    expect(flow.storage.execution.providerPause(job.id)?.code).toBe(
      "subscription-connection-changed",
    )
    expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(0)
    expect(flow.storage.counts().attempts).toBe(0)
    expect(await flow.requests()).toHaveLength(0)
    expect(flow.session.session).not.toHaveBeenCalled()
    expect(flow.network).not.toHaveBeenCalled()
  },
)

it("handles no-stage Send as granted but not scheduled, not as completed generation", async () => {
  const flow = await sendFixture("no-stage")
  expect(flow.sent.status).toBe(200)
  expect(await flow.sent.json()).toMatchObject({ analysisProgress: "not-scheduled" })
  expect(flow.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
  expect((await flow.invoke()).kind).toBe("idle")
  expect(await flow.requests()).toHaveLength(0)
  expect(flow.session.session).not.toHaveBeenCalled()
  expect(flow.network).not.toHaveBeenCalled()
})
