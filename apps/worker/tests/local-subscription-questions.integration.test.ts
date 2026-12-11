import { BookMapPipeline } from "@reading-studio/generation"
import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { questionsStage } from "../src/production-questions.ts"
import { managedQuestionOutput } from "./managed-question-fixture.ts"
import {
  completedInvocation,
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "./managed-workflow-fixture.ts"
import { pendingQuestions, preparedAnalysis } from "./managed-workflow-steps.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it.each([false, true])(
  "persists cited questions with optional citation fields (after approved review=%s)",
  async (renewApproval) => {
    // Given
    const flow = await managedWorkflowFixture()
    resources.push(flow)
    await preparedAnalysis(flow)
    let analysis = flow.analysis()
    const bookJobs = flow.storage.execution
      .listSetupJobs(flow.setupId)
      .filter((job) => job.stage === "analysis")
    expect(bookJobs).toHaveLength(5)
    let questionJob = pendingQuestions(flow)
    const originalQuestionJob = questionJob
    if (renewApproval) {
      const stopped = await flow.invoke({ fixtureTransport: "bad-request" })
      expect(stopped).toMatchObject({
        kind: "provider",
        job: { stage: "questions", state: "paused", reason: "owner" },
      })
      const setup = flow.storage.sources.getSetup(flow.setupId)
      const grant = flow.storage.sources.getGrant(flow.grantId)
      if (!setup || !grant) throw new TypeError("Missing original reviewed authority")
      const renewed = flow.storage.sources.appendSetup({
        record: { ...setup, id: "setup-approved-again" },
        parentRevisionId: setup.id,
      })
      const approved = flow.storage.sources.appendGrant({
        ...grant,
        id: "grant-approved-again",
        setupRevisionId: renewed.id,
      })
      const pipeline = new BookMapPipeline(flow.authority())
      const pending = pipeline.prepare(renewed.id, approved.id)
      expect(pending.status).toBe("partial")
      const automatic = useManagedBookReplies(flow)
      for (let step = 0; step < 5; step++) completedInvocation(await flow.invoke())
      automatic.mockRestore()
      const reused = pipeline.prepare(renewed.id, approved.id)
      expect(reused.status).toBe("successful")
      expect(reused.id).not.toBe(analysis.id)
      analysis = reused
      queueQuestions(flow.storage, renewed.id, approved.id, reused)
      expect(flow.storage.execution.getRun(questionJob.runId)?.reservedCalls).toBe(1)
      const next = flow.storage.execution
        .listSetupJobs(renewed.id)
        .find((job) => job.stage === "questions")
      if (!next) throw new TypeError("Renewed questions missing")
      questionJob = next
    }
    const { wire, source } = managedQuestionOutput(flow, questionJob)
    expect(source.pageLabel).toBeUndefined()
    expect(questionsStage(flow.storage, questionJob).schema.safeParse(wire).success).toBe(true)
    // When
    const result = completedInvocation(await flow.invoke(wire))
    // Then
    expect(result.stage).toBe("questions")
    expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
    expect(flow.storage.execution.listAttempts(questionJob.runId)).toHaveLength(1)
    completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
    expect(flow.storage.interviews.latest(flow.studyId)?.steps[0]?.question.options).toHaveLength(2)
    expect(
      flow.storage.interviews.latest(flow.studyId)?.steps[0]?.question.analysisRevisionId,
    ).toBe(analysis.id)
    if (renewApproval) {
      expect(flow.storage.execution.getJob(originalQuestionJob.id)).toMatchObject({
        state: "paused",
        reason: "owner",
      })
      expect(flow.storage.execution.listAttempts(originalQuestionJob.runId)).toHaveLength(1)
      expect(flow.storage.execution.getRun(originalQuestionJob.runId)?.reservedCalls).toBe(1)
    }
    for (const job of bookJobs) {
      expect(flow.storage.execution.getJob(job.id)?.state).toBe("completed")
      expect(flow.storage.execution.listAttempts(job.runId)).toHaveLength(1)
    }
    const requests = await flow.requests()
    expect(requests).toHaveLength(renewApproval ? 13 : 7)
    expect(requests[0]?.outputSchema).toBeDefined()
    expect(requests[renewApproval ? 11 : 5]?.outputSchema).toBeDefined()
    const attempt = flow.storage.execution.listAttempts(questionJob.runId)[0]
    const receipt = attempt && flow.storage.execution.getAttemptReceipt(attempt.id)
    if (!receipt) throw new TypeError("Missing managed questions receipt")
    expect(
      z
        .object({ outputFormat: z.literal("native-json-schema") })
        .safeParse(JSON.parse(new TextDecoder().decode(receipt))).success,
    ).toBe(true)
    expect(flow.network).not.toHaveBeenCalled()
    expect(flow.login).not.toHaveBeenCalled()
  },
)

import { useManagedBookReplies } from "./managed-startup-fixture.ts"
