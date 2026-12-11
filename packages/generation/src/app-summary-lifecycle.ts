import { randomUUID } from "node:crypto"
import {
  APP_SUMMARY_POLICY,
  Job,
  NormalizedStudySetup,
  RunBudget,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { defaultSettings, ProviderError } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import { SummaryPreparationError, summaryReview } from "./app-summary-review.ts"

export function createSummaryDraft(
  storage: Storage,
  input: {
    readonly studyId: string
    readonly normalizationId: string
    readonly model: string
    readonly destination: NonNullable<StudySetupRevision["analysis"]["destination"]>
  },
) {
  const normalization = storage.sources.getNormalization(input.normalizationId)
  if (!normalization) throw new ProviderError("unauthorized")
  const scope = normalization.resources
    .filter((resource) => resource.status === "included")
    .map((resource) => ({
      resourcePath: resource.path,
      blockIds: resource.blocks.map((block) => block.id),
    }))
  if (
    !normalization.resources.some(
      (resource) =>
        resource.status === "included" && resource.blocks.some((block) => block.text.trim()),
    )
  )
    throw new SummaryPreparationError("summary-empty-input")
  const setup = NormalizedStudySetup.parse({
    normalization,
    setup: {
      id: randomUUID(),
      studyId: input.studyId,
      editionId: normalization.editionId,
      analysis: {
        editionHash: normalization.editionHash,
        normalizationRevisionId: normalization.id,
        scope: { kind: "whole-document", selected: scope, exclusions: [] },
        provider: "chatgpt-subscription",
        model: input.model,
        destination: input.destination,
        analysisPromptVersion: APP_SUMMARY_POLICY.version,
        analysisSchemaVersion: APP_SUMMARY_POLICY.version,
        settings: defaultSettings,
      },
      generation: {
        promptVersion: APP_SUMMARY_POLICY.version,
        schemaVersion: APP_SUMMARY_POLICY.version,
        settings: defaultSettings,
      },
    },
  }).setup
  const review = summaryReview(storage, setup)
  storage.sources.appendSetup({
    record: setup,
    parentRevisionId: storage.sources.getLatestSetup(setup.studyId)?.id ?? null,
  })
  return review
}

export function queueSummary(storage: Storage, setup: StudySetupRevision, ownerId: string) {
  return storage.atomicWrite(() => {
    const id = `summary-${setup.id}`
    const existing = storage.execution.getJob(id)
    if (existing) return existing
    const installationId = storage.sources.getInstallation(ownerId)
    if (!installationId) throw new ProviderError("unauthorized")
    const grant = storage.sources.appendGrant({
      id: `grant-${setup.id}`,
      setupRevisionId: setup.id,
      kind: "active",
      ownerId,
      installationId,
      destination: setup.analysis.destination,
      categories: ["book-text"],
      approvedAt: new Date().toISOString(),
    })
    const inputRevisionId = storage.workflow.ensureAnalysisInput(setup.id)
    storage.execution.appendRun({
      id,
      inputRevisionId,
      state: "running",
      reservedCalls: 0,
      budget: RunBudget.parse({
        maxCalls: APP_SUMMARY_POLICY.maxAttempts,
        maxSchemaRepairs: 0,
        maxTransientRetries: 0,
      }),
    })
    return storage.execution.appendJob(
      Job.parse({
        id,
        runId: id,
        inputRevisionId,
        setupRevisionId: setup.id,
        provider: setup.analysis.provider,
        model: setup.analysis.model,
        promptVersion: APP_SUMMARY_POLICY.version,
        schemaVersion: APP_SUMMARY_POLICY.version,
        stage: "analysis",
        grant,
        checkpoint: null,
        cancellationRequested: false,
        usage: { kind: "known", inputTokens: 0, outputTokens: 0 },
        state: "queued",
      }),
    )
  })
}
