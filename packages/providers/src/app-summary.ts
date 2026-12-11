import {
  APP_SUMMARY_POLICY,
  type Job,
  JobAuthorization,
  NormalizedStudySetup,
  type StudySetupRevision,
  sameSubscriptionDestination,
  subscriptionDestination,
  TransmissionAuthorization,
} from "@reading-studio/contracts"
import { SubscriptionLoginError } from "@reading-studio/storage"
import type { ProviderAuthority } from "./authorization.ts"
import { ProviderError } from "./catalog.ts"
import { dispatchLocalCodex } from "./local-codex-dispatch.ts"
import { localRequestBinding } from "./local-tool-request.ts"
import type { ProviderReceipt } from "./provider-receipt.ts"
import type { StructuredRequest } from "./structured-request.ts"

export function requireSummaryConnection(authority: ProviderAuthority, setup: StudySetupRevision) {
  const { storage, installationId } = authority
  if (
    !authority.localSubscriptions ||
    setup.analysis.provider !== "chatgpt-subscription" ||
    setup.analysis.analysisPromptVersion !== APP_SUMMARY_POLICY.version ||
    setup.analysis.analysisSchemaVersion !== APP_SUMMARY_POLICY.version ||
    setup.analysis.processing ||
    setup.analysis.purpose ||
    setup.experimentalCoverageOptIn ||
    setup.batchedVerificationReserve
  )
    throw new ProviderError("unauthorized")
  const login = storage.subscriptionLogin
  if (!login.canDispatch(installationId)) throw new ProviderError("subscription-unverified")
  const state = login.status(installationId)
  const destination = subscriptionDestination("chatgpt-subscription", installationId, state)
  if (
    destination?.executionPolicy !== "tool-managed-v1" ||
    !sameSubscriptionDestination(destination, setup.analysis.destination) ||
    storage.subscriptionConnections.revision(installationId, "chatgpt-subscription") !==
      destination.connectionRevision
  )
    throw new ProviderError("subscription-connection-changed")
  if (!state.models.some((model) => model.model === setup.analysis.model))
    throw new ProviderError("unsupported-model")
}

export function authorizeAppSummary(authority: ProviderAuthority, job: Job) {
  const { storage, ownerId, installationId } = authority
  storage.liveStudyGuard.assertJob(job)
  const setup = storage.sources.getSetup(job.setupRevisionId)
  const authorization = TransmissionAuthorization.safeParse({
    setup,
    grant: storage.sources.getGrant(job.grant.id),
    ownerId,
    installationId,
    categories: ["book-text"],
  })
  if (
    !authorization.success ||
    !JobAuthorization.safeParse({ job, authorization: authorization.data }).success ||
    job.stage !== "analysis" ||
    job.promptVersion !== APP_SUMMARY_POLICY.version ||
    job.schemaVersion !== APP_SUMMARY_POLICY.version ||
    job.id !== `summary-${job.setupRevisionId}` ||
    job.runId !== `summary-${job.setupRevisionId}`
  )
    throw new ProviderError("unauthorized")
  const approved = authorization.data.setup
  if (
    storage.sources.getLatestSetup(approved.studyId)?.id !== approved.id ||
    !storage.sources
      .listStudiesByEdition(approved.editionId)
      .some((study) => study.id === approved.studyId && study.ownerId === ownerId)
  )
    throw new ProviderError("unauthorized")
  const linked = NormalizedStudySetup.safeParse({
    setup: approved,
    normalization: storage.sources.getNormalization(approved.analysis.normalizationRevisionId),
  })
  if (!linked.success || approved.analysis.scope.kind !== "whole-document")
    throw new ProviderError("unauthorized")
  requireSummaryConnection(authority, approved)
  return linked.data
}

export class AppSummaryAdapter {
  constructor(
    private readonly authority: ProviderAuthority,
    private readonly job: Job,
  ) {}

  async dispatch(request: StructuredRequest): Promise<ProviderReceipt> {
    const { storage, installationId } = this.authority
    const approved = authorizeAppSummary(this.authority, this.job)
    if (request.model !== approved.setup.analysis.model)
      throw new ProviderError("unsupported-model")
    const deadline = new AbortController()
    const signal = AbortSignal.any([request.signal, deadline.signal])
    const timer = setTimeout(() => deadline.abort(), APP_SUMMARY_POLICY.timeoutMs)
    let collected = 0
    let stop: (() => void) | undefined
    const abort = () => stop?.()
    signal.addEventListener("abort", abort, { once: true })
    let rejectInterrupted: ((error: ProviderError) => void) | undefined
    const interrupted = new Promise<never>((_resolve, reject) => {
      rejectInterrupted = reject
    })
    const interrupt = () => rejectInterrupted?.(new ProviderError("outcome-unknown"))
    if (signal.aborted) interrupt()
    else signal.addEventListener("abort", interrupt, { once: true })
    try {
      const operation = storage.subscriptionLogin.withSession(
        installationId,
        async (session) => {
          stop = () => session.rpc.stop()
          if (signal.aborted) throw new ProviderError("outcome-unknown")
          const destination = subscriptionDestination(
            "chatgpt-subscription",
            installationId,
            session.state,
          )
          if (
            !sameSubscriptionDestination(
              destination ?? undefined,
              approved.setup.analysis.destination,
            ) ||
            !session.state.models.some((model) => model.model === request.model)
          )
            throw new ProviderError("subscription-connection-changed")
          const authorize = () => {
            authorizeAppSummary(this.authority, this.job)
            const current = storage.execution.getJob(this.job.id)
            if (
              !session.rpc.profileAllowed() ||
              session.rpc.clientRequestRejected ||
              signal.aborted ||
              current?.state !== "running" ||
              current.cancellationRequested
            )
              throw new ProviderError("unauthorized")
          }
          const watch = session.rpc.subscribe((method, raw) => {
            collected += Buffer.byteLength(JSON.stringify({ method, params: raw }), "utf8")
            if (collected > APP_SUMMARY_POLICY.maxCollectedResponseBytes) deadline.abort()
          })
          const guard = setInterval(() => {
            try {
              authorize()
            } catch (error) {
              if (!(error instanceof ProviderError)) throw error
              deadline.abort()
            }
          }, 100)
          guard.unref()
          try {
            const receipt = await dispatchLocalCodex(
              session,
              { ...request, signal },
              {
                authorize,
                maxFrameBytes: APP_SUMMARY_POLICY.maxRequestBytes,
                binding: localRequestBinding(request, {
                  setupId: approved.setup.id,
                  grantId: this.job.grant.id,
                  jobId: this.job.id,
                  destination,
                  capacityId: APP_SUMMARY_POLICY.version,
                }),
              },
            )
            authorize()
            return receipt
          } finally {
            watch()
            clearInterval(guard)
          }
        },
        false,
      )
      return await Promise.race([operation, interrupted])
    } catch (error) {
      if (error instanceof SubscriptionLoginError) throw new ProviderError("outcome-unknown")
      throw error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener("abort", abort)
      signal.removeEventListener("abort", interrupt)
      stop?.()
    }
  }
}
