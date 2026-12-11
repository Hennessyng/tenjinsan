import { queueGenerationStage } from "@reading-studio/generation/provider-stages"
import { LocalSubscriptionAdapter } from "@reading-studio/providers"
import { expect, it, vi } from "vitest"
import { generationFixture, generationWorker } from "./managed-generation-fixture.ts"
import { completedInvocation } from "./managed-workflow-fixture.ts"
import { lessonOutput } from "./managed-workflow-outputs.ts"

it.each([true, false])(
  "uses approved outline and %s derived/context consent for a bilingual managed lesson",
  async (consent) => {
    // Given
    const { flow, outline } = await generationFixture({ queue: false })
    const grant = flow.storage.sources.getGrant(flow.grantId)
    if (!grant) throw new TypeError("Missing grant")
    const selected = consent
      ? grant
      : flow.storage.sources.appendGrant({ ...grant, id: "book-only", categories: ["book-text"] })
    queueGenerationStage(flow.storage, "lesson", outline.id, flow.setupId, selected.id)
    const before = (await flow.requests()).length
    // When
    const result = await flow.invoke(lessonOutput(flow, 0))
    // Then
    if (consent) {
      const job = completedInvocation(result)
      expect(job.stage).toBe("lesson")
      expect(await flow.requests()).toHaveLength(before + 1)
      expect(flow.storage.workflow.getLesson(`lesson-${job.id}`)).toBeNull()
      completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
      const lesson = flow.storage.workflow.getLesson(`lesson-${job.id}`)
      expect(lesson?.sections).toHaveLength(1)
      expect(lesson?.sections[0]?.attribution).toEqual(
        lessonOutput(flow, 0).sections[0]?.attribution,
      )
      expect(lesson?.sections[0]?.content.en).toBeTruthy()
      expect(lesson?.sections[0]?.content.ja).toBeTruthy()
      expect(await flow.requests()).toHaveLength(before + 2)
    } else {
      expect(result).toMatchObject({
        kind: "provider",
        job: { state: "failed", error: { code: "unauthorized" } },
      })
      expect(await flow.requests()).toHaveLength(before)
      expect(flow.storage.counts().lessons).toBe(0)
    }
    expect(flow.network).not.toHaveBeenCalled()
  },
)

it("rejects foreign lesson citations within the bounded repair allowance", async () => {
  // Given
  const { flow, outline } = await generationFixture()
  const before = (await flow.requests()).length
  const output = lessonOutput(flow, 0)
  const span = outline.content.sections[0]?.sources[0]
  if (!span) throw new TypeError("Missing approved lesson citation")
  const foreign = {
    ...output,
    sections: output.sections.map((section) => ({
      ...section,
      attribution: { kind: "interpretation", sources: [{ ...span, blockId: "foreign-block" }] },
    })),
  }
  // When
  const result = await flow.invoke(foreign, foreign)
  // Then
  expect(result).toMatchObject({
    kind: "provider",
    job: { state: "failed", error: { code: "malformed-output" } },
  })
  expect(await flow.requests()).toHaveLength(before + 2)
  expect(flow.storage.counts().lessons).toBe(0)
  expect(flow.network).not.toHaveBeenCalled()
})

it("retains a cancelled section's accepted receipt without materialization or restart replay", async () => {
  // Given
  const { flow } = await generationFixture()
  const before = (await flow.requests()).length
  const job = flow.storage.execution
    .listSetupJobs(flow.setupId)
    .find((entry) => entry.stage === "lesson")
  if (!job) throw new TypeError("Missing queued section")
  const dispatch = LocalSubscriptionAdapter.prototype.dispatch
  vi.spyOn(LocalSubscriptionAdapter.prototype, "dispatch").mockImplementation(async function (
    this: LocalSubscriptionAdapter,
    request,
  ) {
    const receipt = await dispatch.call(this, request)
    flow.storage.execution.requestCancellation({ jobId: job.id })
    return receipt
  })
  // When
  const result = await flow.invoke(lessonOutput(flow, 0))
  await flow.reopen()
  const restarted = await generationWorker(flow, {
    clock: () => new Date(Date.now() + 120001),
  }).runNext()
  // Then
  expect(result).toMatchObject({
    kind: "provider",
    job: { state: "cancelled", usage: { kind: "known", inputTokens: 8, outputTokens: 4 } },
  })
  expect(flow.storage.execution.listAttempts(job.runId)).toMatchObject([
    { state: "response-received" },
  ])
  expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(1)
  expect(restarted.kind).toBe("idle")
  expect(await flow.requests()).toHaveLength(before + 1)
  expect(flow.storage.counts().lessons).toBe(0)
  expect(flow.network).not.toHaveBeenCalled()
})
