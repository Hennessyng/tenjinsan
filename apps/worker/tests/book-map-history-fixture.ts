import {
  AnalysisRevision,
  analysisCacheKey,
  contentDigest,
  Job,
  SourceSpan,
} from "@reading-studio/contracts"
import { prepareBookMapScope } from "@reading-studio/generation"
import type { bookMapFixture } from "./book-map-fixture.ts"

export function seedBookHistory(
  fixture: ReturnType<typeof bookMapFixture>,
  input: { readonly setupId?: string; readonly grantId?: string; readonly completed?: number } = {},
) {
  const { storage } = fixture
  const setup = storage.sources.getSetup(input.setupId ?? "setup-1")
  const grant = storage.sources.getGrant(input.grantId ?? "grant-1")
  const normalization =
    setup && storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  if (!setup || !grant || !normalization) throw new TypeError("Missing historical source context")
  const scope = prepareBookMapScope(setup, normalization)
  if (scope.kind !== "ready") throw new TypeError("Historical source is not bounded")
  const completed = input.completed ?? scope.windows.length
  const now = "2026-09-23T00:00:00Z"
  const reserve = (index: number) => {
    const id = `history-${setup.id}-${index}`
    const inputRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
    storage.execution.appendRun({
      id,
      inputRevisionId,
      budget: { maxCalls: 1 },
      reservedCalls: 0,
      state: "running",
    })
    storage.execution.appendJob(
      Job.parse({
        id,
        runId: id,
        inputRevisionId,
        setupRevisionId: setup.id,
        provider: setup.analysis.provider,
        model: setup.analysis.model,
        promptVersion: setup.analysis.analysisPromptVersion,
        schemaVersion: setup.analysis.analysisSchemaVersion,
        grant,
        stage: "analysis",
        checkpoint: null,
        cancellationRequested: false,
        state: "queued",
        usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
      }),
    )
    const job = storage.execution.claimNextJob({
      token: id,
      now,
      expiresAt: "2026-09-23T00:10:00Z",
    })
    if (job?.state !== "running") throw new TypeError("Missing historical seed claim")
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
    const attempt = storage.execution.reserveAttempt({
      ...lease,
      attemptId: `receipt-${id}`,
      preparedAt: now,
    })
    return { lease, attempt }
  }
  const findings = scope.windows.slice(0, completed).map((window, index) => {
    const source = SourceSpan.parse({
      editionId: setup.editionId,
      normalizationRevisionId: normalization.id,
      resourcePath: window.resourcePath,
      blockId: window.blockId,
      start: window.start,
      end: Math.min(window.start + 9, window.end),
      originalFragment: window.text.slice(0, 9),
      ...(window.pageLabel ? { pageLabel: window.pageLabel } : {}),
    })
    const { lease, attempt } = reserve(index)
    if (attempt.kind !== "prepared") throw new TypeError("Historical seed exceeded its budget")
    storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: attempt.attempt.id,
      dispatchedAt: now,
    })
    const text = JSON.stringify({
      claims: [{ text: "Historical interpretation", start: source.start, end: source.end }],
      concepts: [],
      qualifications: [
        { text: "Quiet company can matter too.", start: source.start, end: source.end },
      ],
    })
    storage.execution.recordAttemptReceipt({
      ...lease,
      attemptId: attempt.attempt.id,
      receivedAt: now,
      responseBody: Buffer.from(
        JSON.stringify({ kind: "output", text, usage: { kind: "unknown" } }),
      ),
      usage: { kind: "unknown" },
    })
    storage.execution.completeJob({ ...lease, resultHash: contentDigest(text) })
    return { id: `historical-${index}`, text: "Historical interpretation", sources: [source] }
  })
  const cacheKey = analysisCacheKey(setup.analysis)
  const analysis = storage.workflow.appendAnalysis({
    record: AnalysisRevision.parse({
      id: `archive-${contentDigest(JSON.stringify([cacheKey, completed]))}`,
      editionId: setup.editionId,
      cacheInput: setup.analysis,
      cacheKey,
      status: completed === scope.windows.length ? "successful" : "partial",
      chapters: setup.analysis.scope.selected.map((chapter) => ({
        ...chapter,
        status: scope.windows.every(
          (window, index) => window.resourcePath !== chapter.resourcePath || index < completed,
        )
          ? "complete"
          : "pending",
      })),
      claims: findings,
      concepts: [],
      qualifications: findings.map((finding) => ({
        ...finding,
        id: `qualification-${finding.id}`,
        text: "Quiet company can matter too.",
      })),
    }),
    parentRevisionId: null,
  })
  return {
    setup,
    grant,
    analysis,
    windowCount: scope.windows.length,
    reserveNext: () => reserve(completed).attempt,
  }
}
