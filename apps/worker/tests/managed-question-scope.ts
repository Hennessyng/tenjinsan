import { Job, StudySetupRevision } from "@reading-studio/contracts"
import { BookMapPipeline, proposeNormalBatchedDraft } from "@reading-studio/generation"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"
import { managedQuestionOutput } from "./managed-question-fixture.ts"
import type { ManagedWorkflow } from "./managed-workflow-fixture.ts"

export async function managedQuestionScope(flow: ManagedWorkflow, name: string, shared = false) {
  const { storage } = flow
  const base = storage.sources.getSetup(flow.setupId)
  const original = storage.sources.getGrant(flow.grantId)
  if (!base || !original) throw new TypeError("Missing normal managed consent")
  storage.sources.createStudy({
    id: `study-${name}`,
    ownerId: original.ownerId,
    editionId: base.editionId,
  })
  const { batchedVerificationReserve: _reserve, ...unbound } = base
  const { batchReserveId: _reserveId, ...processing } = base.analysis.processing ?? {}
  const normalization = storage.sources.getNormalization(base.analysis.normalizationRevisionId)
  if (!normalization) throw new TypeError("Missing scope original")
  const proposed = await proposeNormalBatchedDraft({
    setup: StudySetupRevision.parse({
      ...unbound,
      id: `setup-${name}`,
      studyId: `study-${name}`,
      analysis: {
        ...base.analysis,
        processing,
        settings: {
          ...base.analysis.settings,
          maxOutputTokens: shared || name === "prior" ? 1000 : 999,
        },
      },
    }),
    normalization,
    capacity: flow.capacity,
    cap: 64,
    used: 0,
  })
  if (proposed.kind !== "ready") throw new TypeError("Scope reserve could not be rebound")
  const setup = storage.sources.appendSetup({
    record: proposed.setup,
    parentRevisionId: null,
  })
  const grant = storage.sources.appendGrant({
    ...original,
    id: `grant-${name}`,
    setupRevisionId: setup.id,
  })
  const pipeline = new BookMapPipeline(flow.authority())
  const runtime = new WorkerRuntime({
    storage,
    clock: () => new Date(),
    leaseDurationMs: 120000,
    tokenFactory: () => `book-${name}`,
    attemptIdFactory: (n) => `book-${name}-${n}`,
    resolveStage: (job) => resolveProductionStage(flow.authority(), job),
  })
  let analysis = pipeline.prepare(setup.id, grant.id)
  for (let step = 0; step < 12 && analysis.status !== "successful"; step++) {
    await runtime.runNext()
    analysis = pipeline.prepare(setup.id, grant.id)
  }
  if (analysis.status !== "successful") throw new TypeError("Current book scope was not verified")
  const contextRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
  const preview = Job.parse({
    id: `preview-${name}`,
    runId: `preview-${name}`,
    setupRevisionId: setup.id,
    inputRevisionId: contextRevisionId,
    provider: setup.analysis.provider,
    model: setup.analysis.model,
    promptVersion: setup.generation.promptVersion,
    schemaVersion: setup.generation.schemaVersion,
    grant,
    stage: "questions",
    state: "queued",
    checkpoint: null,
    cancellationRequested: false,
    usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
  })
  const { draft, wire } = managedQuestionOutput(flow, preview, 2)
  return {
    setup,
    grant,
    analysis,
    draft,
    wire,
    input: {
      analysis,
      context: {
        revisionId: contextRevisionId,
        studyId: setup.studyId,
        preferredGoalKeys: [],
        customQuestion: null,
      },
      expected: { analysisRevisionId: analysis.id, contextRevisionId, studyId: setup.studyId },
    },
  }
}
export type ManagedQuestionScope = Awaited<ReturnType<typeof managedQuestionScope>>
