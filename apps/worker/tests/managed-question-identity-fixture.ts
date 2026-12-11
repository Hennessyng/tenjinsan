import { randomUUID } from "node:crypto"
import { contentDigest, type Job } from "@reading-studio/contracts"
import { generateQuestions } from "@reading-studio/generation/questions"
import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { LocalSubscriptionAdapter } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import { expect, vi } from "vitest"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"
import { managedQuestionOutput } from "./managed-question-fixture.ts"
import { type ManagedQuestionScope, managedQuestionScope } from "./managed-question-scope.ts"
import { managedWorkflowFixture } from "./managed-workflow-fixture.ts"
import { WholeBookAdapter } from "./whole-book-fixture.ts"

export async function managedQuestionIdentityFixture() {
  const flow = await managedWorkflowFixture({ queueStages: false })
  const { storage } = flow
  const native = LocalSubscriptionAdapter.prototype.dispatch
  const authored = new WholeBookAdapter()
  const dispatch = vi
    .spyOn(LocalSubscriptionAdapter.prototype, "dispatch")
    .mockImplementation(async function (this: LocalSubscriptionAdapter, request) {
      const question = storage.execution
        .listOwnerJobs(flow.authority().ownerId)
        .find((job) => job.stage === "questions" && job.state === "running")
      if (question) await flow.respond(managedQuestionOutput(flow, question, 2).wire)
      else {
        const result = await authored.dispatch(request)
        if (result.kind !== "output") throw new TypeError("Missing synthetic verdict/map")
        await flow.respond(JSON.parse(result.text))
      }
      return native.call(this, request)
    })
  let source: Job | undefined
  let replayId: string | undefined
  function worker(
    callback?: (store: Storage, source: Job, executing: Job) => void,
    clock: () => Date = () => new Date(),
  ) {
    return new WorkerRuntime({
      storage,
      clock,
      leaseDurationMs: 120000,
      tokenFactory: randomUUID,
      attemptIdFactory: () => randomUUID(),
      resolveStage: async (job) => {
        if (job.id === "local-other")
          return { kind: "local", execute: () => contentDigest("synthetic-local-result") }
        const stage = await resolveProductionStage({ ...flow.authority(), clock }, job)
        if (!callback || stage.kind !== "structured" || job.id !== replayId) return stage
        const captured = source
        if (!captured) throw new TypeError("Missing captured generation")
        return {
          ...stage,
          request: { ...stage.request, onValidated: () => callback(storage, captured, job) },
        }
      },
    })
  }
  async function capture(current: ManagedQuestionScope, checkReceiptOnly = false) {
    queueQuestions(storage, current.setup.id, current.grant.id, current.analysis)
    const generated = await worker().runNext()
    if (
      generated.kind !== "provider" ||
      generated.job.stage !== "questions" ||
      generated.job.state !== "completed"
    )
      throw new TypeError("Missing current generated receipt")
    source = generated.job
    const check = storage.execution
      .listSetupJobs(current.setup.id)
      .find((job) => job.id.startsWith("check-"))
    if (!check) throw new TypeError("Missing original check")
    replayId = check.id
    if (checkReceiptOnly) {
      try {
        await worker(
          () => {
            throw new TypeError("Captured verification receipt")
          },
          () => new Date(Date.now() - 240000),
        ).runNext()
        throw new TypeError("Expected verification checkpoint interruption")
      } catch (error) {
        if (!(error instanceof TypeError) || error.message !== "Captured verification receipt")
          throw error
      }
    } else {
      const checked = await worker().runNext()
      if (checked.kind !== "provider" || checked.job.state !== "completed")
        throw new TypeError("Missing verified receipt")
    }
    for (const recorded of [generated.job, check]) {
      expect(storage.execution.listAttempts(recorded.runId)).toMatchObject([
        { state: "response-received" },
      ])
      expect(storage.execution.getRun(recorded.runId)).toMatchObject({
        reservedCalls: 1,
        budget: { maxCalls: 2, maxSchemaRepairs: 1 },
      })
    }
    dispatch.mockClear()
    return {
      job: generated.job,
      replay: storage.execution.getJob(check.id),
      receipts: () =>
        [generated.job, check].flatMap((recorded) =>
          storage.execution
            .listAttempts(recorded.runId)
            .map((attempt) => storage.execution.getAttemptReceipt(attempt.id)),
        ),
    }
  }
  function legacy(current: ManagedQuestionScope) {
    const bank = generateQuestions(current.input, current.draft)
    for (const lens of bank.lenses)
      storage.workflow.appendQuestion({ record: lens.question, parentRevisionId: null })
    return storage.interviews.create({
      id: `legacy-${current.setup.id}`,
      studyId: current.setup.studyId,
      analysisRevisionId: current.analysis.id,
      contextRevisionId: current.input.context.revisionId,
      groups: bank.groups,
      shortlist: bank.shortlist,
      steps: bank.lenses.map((lens) => ({
        groupId: lens.groupId,
        purpose: "preference",
        question: lens.question,
      })),
    })
  }
  function local(current: ManagedQuestionScope) {
    storage.execution.appendRun({
      id: "local-other",
      inputRevisionId: current.input.context.revisionId,
      budget: { maxCalls: 2 },
      reservedCalls: 0,
      state: "running",
    })
    storage.execution.appendJob({
      id: "local-other",
      runId: "local-other",
      inputRevisionId: current.input.context.revisionId,
      setupRevisionId: current.setup.id,
      provider: current.setup.analysis.provider,
      model: current.setup.analysis.model,
      promptVersion: current.setup.analysis.analysisPromptVersion,
      schemaVersion: current.setup.analysis.analysisSchemaVersion,
      grant: current.grant,
      stage: "analysis",
      checkpoint: null,
      cancellationRequested: false,
      usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
      state: "queued",
    })
  }
  return {
    flow,
    storage,
    scope: (name: string, shared = false) => managedQuestionScope(flow, name, shared),
    capture,
    legacy,
    local,
    worker,
    dispatch,
    close: flow.close,
  }
}
