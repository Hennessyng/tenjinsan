import {
  analysisCacheKey,
  LOCAL_CHATGPT_INFERENCE_POLICY,
  type SetupAnalysisProgress,
  SetupSchedulingFailure,
  type StudySetupRevision,
  setupProgressUrl,
  TransmissionGrant,
} from "@reading-studio/contracts"
import { BookMapPipeline } from "@reading-studio/generation"
import {
  QuestionsHandoffError,
  questionBankStatus,
  queueQuestions,
} from "@reading-studio/generation/queue-questions"
import { type ProviderAuthority, ProviderError } from "@reading-studio/providers"
import { ImmutableRecordError, type SourceRepository, type Storage } from "@reading-studio/storage"
import { setupReviewUrl } from "./setup-review-url.ts"

export function setupAnalysisProgress(
  storage: Storage | undefined,
  setup: StudySetupRevision,
  grantId: string,
): SetupAnalysisProgress {
  if (!storage) return "unknown"
  const analysis = storage.workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis), {
    setupId: setup.id,
    grantId,
  })
  const bankStatus = questionBankStatus(storage, setup, analysis)
  switch (bankStatus) {
    case "compatible":
      return "questions-ready"
    case "incompatible":
      return "bank-incompatible"
    case "missing":
      break
    default:
      return assertNever(bankStatus)
  }
  const jobs = storage.execution
    .listSetupJobs(setup.id)
    .filter(
      (job) => (job.stage === "analysis" || job.stage === "questions") && job.grant.id === grantId,
    )
  const questions = jobs.filter((job) => job.stage === "questions")
  if (questions.some((job) => job.state === "paused" && job.reason === "outcome_unknown"))
    return "questions-unknown"
  if (questions.some((job) => job.state === "queued" || job.state === "running"))
    return "questions-queued"
  if (
    questions.length > 0 &&
    jobs.some(
      (job) => job.id.startsWith("check-") && (job.state === "queued" || job.state === "running"),
    )
  )
    return "questions-queued"
  if (questions.length > 0) return "questions-attention"
  if (analysis) return "analysis-ready"
  if (jobs.some((job) => job.state === "queued" || job.state === "running")) return "queued"
  return jobs.length > 0 ? "attention" : "not-scheduled"
}

function assertNever(value: never): never {
  throw new TypeError(`Unknown question bank status: ${value}`)
}

export function savedSetupDecision(
  storage: Storage | undefined,
  setup: StudySetupRevision,
  grantId: string,
) {
  const analysisProgress = setupAnalysisProgress(storage, setup, grantId)
  const reviewRequired =
    setup.analysis.provider !== "chatgpt-subscription" ||
    setup.analysis.processing?.inferencePolicyVersion !== LOCAL_CHATGPT_INFERENCE_POLICY
  const schedulingFailure = reviewRequired
    ? ("route-re-review-required" as const)
    : (storage?.setupScheduling.failure(grantId) ?? null)
  return {
    decision: "send" as const,
    grantId,
    analysisProgress,
    progressUrl: setupProgressUrl(setup.id),
    schedulingFailure,
    reviewRequired,
    ...(reviewRequired ? { reviewUrl: setupReviewUrl(setup) } : {}),
    canResume:
      !reviewRequired &&
      !(setup.analysis.purpose && analysisProgress === "analysis-ready") &&
      (analysisProgress === "not-scheduled" || analysisProgress === "analysis-ready") &&
      (schedulingFailure === null || schedulingFailure === "scheduling-interrupted"),
    ...(setup.analysis.purpose
      ? {
          purpose: setup.analysis.purpose,
          ...(analysisProgress === "analysis-ready"
            ? { terminal: "verified-analysis" as const }
            : {}),
        }
      : {}),
    ...(!setup.analysis.purpose && analysisProgress === "questions-ready"
      ? { questionsUrl: `/interviews/${encodeURIComponent(setup.studyId)}` }
      : {}),
  }
}

export type SetupSendInput = {
  readonly setupId: string
  readonly grantId: string
  readonly ownerId: string
  readonly installationId: string
}

export function acceptSetupGrant(sources: SourceRepository, input: unknown) {
  const grant = TransmissionGrant.parse(input)
  const retained = () => {
    const existing = sources.getGrant(grant.id)
    if (
      !existing ||
      existing.kind !== grant.kind ||
      existing.setupRevisionId !== grant.setupRevisionId ||
      existing.ownerId !== grant.ownerId ||
      existing.installationId !== grant.installationId
    )
      return null
    return { grant: existing, created: false }
  }
  if (sources.getGrant(grant.id)) return retained()
  try {
    return { grant: sources.appendGrant(grant), created: true }
  } catch (error) {
    if (!(error instanceof ImmutableRecordError)) throw error
    return retained()
  }
}

export function scheduleApprovedSetup(
  onSend: ((input: SetupSendInput) => void) | undefined,
  input: SetupSendInput,
): SetupSchedulingFailure | null {
  try {
    onSend?.(input)
    return null
  } catch (error) {
    if (!(error instanceof Error)) throw error
    const failure =
      error instanceof ProviderError || error instanceof QuestionsHandoffError
        ? SetupSchedulingFailure.parse(error.code)
        : "scheduling-interrupted"
    console.warn(
      JSON.stringify({
        event: "setup-scheduling-incomplete",
        setupId: input.setupId,
        code: failure,
      }),
    )
    return failure
  }
}

export function studySetupSend(
  storage: Storage,
  queueFollowup = true,
  access: boolean | Pick<ProviderAuthority, "localSubscriptions" | "capacity"> = false,
) {
  const providerAccess = typeof access === "boolean" ? { localSubscriptions: access } : access
  return (input: {
    readonly setupId: string
    readonly grantId: string
    readonly ownerId: string
    readonly installationId: string
  }) => {
    const setup = storage.sources.getSetup(input.setupId)
    if (
      setup &&
      questionBankStatus(
        storage,
        setup,
        storage.workflow.findSuccessfulAnalysis(analysisCacheKey(setup.analysis), {
          setupId: setup.id,
          grantId: input.grantId,
        }),
      ) === "incompatible"
    )
      throw new QuestionsHandoffError("bank-incompatible")
    const analysis = new BookMapPipeline({
      storage,
      ownerId: input.ownerId,
      installationId: input.installationId,
      ...providerAccess,
    }).prepare(input.setupId, input.grantId)
    if (queueFollowup && !setup?.analysis.purpose)
      queueQuestions(storage, input.setupId, input.grantId, analysis)
  }
}
