import { randomUUID } from "node:crypto"
import { analysisCacheKey } from "@reading-studio/contracts"
import { BookMapPipeline } from "@reading-studio/generation"
import { LocalSubscriptionAdapter } from "@reading-studio/providers"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { vi } from "vitest"
import { advanceProductionStage } from "../src/production-handoffs.ts"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"
import { managedQuestionOutput } from "./managed-question-fixture.ts"
import { managedWorkflowFixture } from "./managed-workflow-fixture.ts"
import { WholeBookAdapter } from "./whole-book-fixture.ts"

export async function questionHandoffFixture(cached = false) {
  const flow = await managedWorkflowFixture({ queueStages: false })
  const { storage } = flow
  const setup = storage.sources.getSetup(flow.setupId)
  const grant = storage.sources.getGrant(flow.grantId)
  if (!setup || !grant) throw new TypeError("Missing managed handoff consent")
  const pipeline = new BookMapPipeline(flow.authority())
  const dispatch = LocalSubscriptionAdapter.prototype.dispatch
  const authored = new WholeBookAdapter()
  vi.spyOn(LocalSubscriptionAdapter.prototype, "dispatch").mockImplementation(async function (
    this: LocalSubscriptionAdapter,
    request,
  ) {
    const question = storage.execution
      .listOwnerJobs(grant.ownerId)
      .find((job) => job.stage === "questions" && job.state === "running")
    let output: unknown
    if (question) output = managedQuestionOutput(flow, question).wire
    else {
      const reply = await authored.dispatch(request)
      if (reply.kind !== "output") throw new TypeError("Missing synthetic book reply")
      output = JSON.parse(reply.text)
    }
    await flow.respond(output)
    return dispatch.call(this, request)
  })
  function worker(persist = true, clock: () => Date = () => new Date()) {
    const runtime = new WorkerRuntime({
      storage,
      clock,
      leaseDurationMs: 120000,
      tokenFactory: randomUUID,
      attemptIdFactory: () => randomUUID(),
      resolveStage: async (job) => {
        const stage = await resolveProductionStage({ ...flow.authority(), clock }, job)
        if (stage.kind !== "structured" || persist || job.stage !== "questions") return stage
        const { onValidated: _persist, ...request } = stage.request
        return { ...stage, request }
      },
    })
    return {
      runNext: async () => {
        const result = await runtime.runNext()
        if (persist && result.kind === "provider")
          advanceProductionStage(storage, result.job, flow.authority())
        return result
      },
    }
  }
  async function completeAnalysis() {
    let analysis = pipeline.prepare(flow.setupId, flow.grantId)
    for (let step = 0; step < 12 && analysis.status !== "successful"; step++) {
      await worker(false).runNext()
      analysis = pipeline.prepare(flow.setupId, flow.grantId)
    }
    if (analysis.status !== "successful") throw new TypeError("Verified cache preparation failed")
    return analysis
  }
  if (cached) await completeAnalysis()
  const graph = completeGraphFixtures()
  const analysis = storage.workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis))
  return {
    flow,
    storage,
    setup,
    grant,
    pipeline,
    completeAnalysis,
    worker,
    fixture: {
      ...graph,
      question: { ...graph.question, ...(analysis ? { analysisRevisionId: analysis.id } : {}) },
    },
    close: flow.close,
  }
}
