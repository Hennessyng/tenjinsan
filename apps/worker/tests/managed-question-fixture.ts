import { randomUUID } from "node:crypto"
import { analysisCacheKey, type Job } from "@reading-studio/contracts"
import { DiscoveryDraft } from "@reading-studio/generation/questions"
import type { ManagedWorkflow } from "./managed-workflow-fixture.ts"
import { syntheticReferenceOutput } from "./question-reference-fixture.ts"

export function managedQuestionOutput(flow: ManagedWorkflow, job: Job, lenses = 1) {
  const setup = flow.storage.sources.getSetup(job.setupRevisionId)
  const analysis =
    setup &&
    flow.storage.workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis), {
      setupId: setup.id,
      grantId: job.grant.id,
    })
  const normalization =
    setup && flow.storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  const source = analysis?.claims[0]?.sources[0]
  if (!setup || !analysis || !normalization || !source)
    throw new TypeError("Missing managed question context")
  const pair = (en: string) => ({ en, ja: `合成 ${en}` })
  const draft = DiscoveryDraft.parse({
    analysisRevisionId: analysis.id,
    contextRevisionId: job.inputRevisionId,
    groups: [{ id: "focus", label: pair("Focus") }],
    lenses: Array.from({ length: lenses }, (_, index) => ({
      id: `lens-${index}`,
      revisionId: `revision-${index}`,
      groupId: "focus",
      learningGoalKey: `goal-${index}`,
      label: pair(`Lens ${index}`),
      rationale: pair(`Reason ${index}`),
      sources: [source],
      complications: [{ label: pair(`Limit ${index}`), sources: [source] }],
      prompt: pair(`Choice ${index}`),
      mode: "single",
      minSelections: 1,
      maxSelections: 1,
      options: [0, 1].map((option) => ({
        id: `option-${index}-${option}`,
        goalKey: `option-${option}`,
        label: pair(`Option ${option}`),
        rationale: pair(`Reason ${option}`),
      })),
    })),
  })
  const wire = syntheticReferenceOutput(
    { setup, analysis, normalization, contextRevisionId: job.inputRevisionId },
    draft,
  )
  return { draft, wire, source }
}

export function cacheQuestionReceipt(flow: ManagedWorkflow, output: unknown) {
  const now = new Date().toISOString()
  const job = flow.storage.execution.claimNextJob({
    token: randomUUID(),
    now,
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  })
  if (job?.state !== "running" || job.stage !== "questions")
    throw new TypeError("Missing managed question claim")
  const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
  const attempt = flow.storage.execution.reserveAttempt({
    ...lease,
    attemptId: randomUUID(),
    preparedAt: now,
  })
  if (attempt.kind !== "prepared") throw new TypeError("Missing cached attempt reservation")
  flow.storage.execution.markAttemptDispatching({
    ...lease,
    attemptId: attempt.attempt.id,
    dispatchedAt: now,
  })
  flow.storage.execution.recordAttemptReceipt({
    ...lease,
    attemptId: attempt.attempt.id,
    receivedAt: now,
    responseBody: Buffer.from(
      JSON.stringify({
        kind: "output",
        text: JSON.stringify(output),
        usage: { kind: "known", inputTokens: 10, outputTokens: 10 },
      }),
    ),
    usage: { kind: "known", inputTokens: 10, outputTokens: 10 },
  })
  return job
}
