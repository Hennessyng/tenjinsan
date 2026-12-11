import {
  APP_SUMMARY_POLICY,
  AppSummaryOutput,
  contentDigest,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { ProviderError, ProviderReceipt } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import { summaryReview } from "./app-summary-review.ts"

export function savedSummary(storage: Storage, setup: StudySetupRevision) {
  const job = storage.execution.getJob(`summary-${setup.id}`)
  const attempts = job ? storage.execution.listAttempts(job.runId) : []
  let output: AppSummaryOutput | null = null
  if (job?.state === "completed") {
    const attempt = attempts.at(-1)
    const bytes = attempt && storage.execution.getAttemptReceipt(attempt.id)
    if (!bytes) throw new ProviderError("analysis-incomplete")
    const receipt = ProviderReceipt.parse(JSON.parse(new TextDecoder().decode(bytes)))
    switch (receipt.kind) {
      case "error":
        throw new ProviderError("analysis-incomplete")
      case "output":
        output = AppSummaryOutput.parse(JSON.parse(receipt.text))
        break
      default: {
        const unreachable: never = receipt
        throw new TypeError(`Unknown summary receipt: ${unreachable}`)
      }
    }
    if (contentDigest(JSON.stringify(output)) !== job.resultHash)
      throw new ProviderError("analysis-incomplete")
  }
  return {
    ...summaryReview(storage, setup),
    job,
    output,
    attempts: attempts.length,
    usageReported: attempts.some(
      (attempt) => attempt.state === "response-received" && attempt.usage.kind === "known",
    ),
    failure: job
      ? (storage.execution.providerPause(job.id)?.code ??
        (job.state === "failed" ? job.error.code : null))
      : null,
  }
}

export function summaryIndex(storage: Storage, revision: string, ownerId: string) {
  const normalization = storage.sources.getNormalization(revision)
  if (!normalization) throw new ProviderError("unauthorized")
  const studies = storage.sources
    .listStudiesByEdition(normalization.editionId)
    .filter((study) => study.ownerId === ownerId)
  if (studies.length === 0) throw new ProviderError("unauthorized")
  const ids = new Set(
    storage.execution
      .listOwnerJobs(ownerId)
      .filter((job) => job.promptVersion === APP_SUMMARY_POLICY.version)
      .map((job) => job.setupRevisionId),
  )
  for (const study of studies) {
    const setup = storage.sources.getLatestSetup(study.id)
    if (setup?.analysis.analysisPromptVersion === APP_SUMMARY_POLICY.version) ids.add(setup.id)
  }
  const summaries = [...ids]
    .flatMap((id) => {
      const setup = storage.sources.getSetup(id)
      if (
        !setup ||
        setup.analysis.normalizationRevisionId !== normalization.id ||
        !studies.some((study) => study.id === setup.studyId)
      )
        return []
      const job = storage.execution.getJob(`summary-${setup.id}`)
      return [
        {
          setupId: setup.id,
          studyId: setup.studyId,
          model: setup.analysis.model,
          state: job?.state ?? "review",
        },
      ]
    })
    .reverse()
  return {
    edition: storage.sources.getEdition(normalization.editionId),
    normalization,
    studies: studies.map((study) => ({ id: study.id })),
    summaries,
  }
}
