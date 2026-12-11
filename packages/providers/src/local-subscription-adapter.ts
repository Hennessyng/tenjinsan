import {
  type Job,
  LocalSubscriptionProvider,
  sameSubscriptionDestination,
  subscriptionDestination,
} from "@reading-studio/contracts"
import { SubscriptionLoginError } from "@reading-studio/storage"
import { z } from "zod"
import type { StructuredRequest } from "./adapter.ts"
import { authorizeSource, type ProviderAuthority } from "./authorization.ts"
import { ProviderError, validateModel } from "./catalog.ts"
import { requireManagedChatGPT } from "./inference-policy.ts"
import { dispatchLocalCodex } from "./local-codex-dispatch.ts"
import { dispatchLocalGrok } from "./local-grok-dispatch.ts"
import {
  localRequestBinding,
  legacyLocalReservationBytes as localRequestBytes,
} from "./local-tool-request.ts"
import type { ProviderReceipt } from "./provider-receipt.ts"
import { requestFitsCapacity } from "./request-capacity.ts"

export class LocalSubscriptionAdapter {
  constructor(
    private readonly authority: ProviderAuthority,
    private readonly job: Job,
  ) {}
  async measure(request: StructuredRequest): Promise<number> {
    return localRequestBytes(LocalSubscriptionProvider.parse(this.job.provider), request)
  }
  async dispatch(request: StructuredRequest): Promise<ProviderReceipt> {
    requireManagedChatGPT(this.job.provider)
    this.authority.storage.liveStudyGuard.assertActive(this.job.setupRevisionId)
    if (!this.authority.localSubscriptions) throw new ProviderError("subscription-unverified")
    const provider = LocalSubscriptionProvider.parse(this.job.provider)
    const approved = authorizeSource(this.authority, this.job)
    if (request.model !== approved.setup.analysis.model)
      throw new ProviderError("unsupported-model")
    const settings =
      this.job.stage === "analysis"
        ? approved.setup.analysis.settings
        : approved.setup.generation.settings
    if (
      request.settings.temperature !== settings.temperature ||
      request.settings.topP !== settings.topP ||
      request.settings.maxOutputTokens !== settings.maxOutputTokens ||
      request.settings.seed !== settings.seed ||
      request.settings.reasoningEffort !== settings.reasoningEffort
    )
      throw new ProviderError("unsupported-settings")
    if (!requestFitsCapacity(request, localRequestBytes(provider, request), approved.capacity))
      throw new ProviderError("capacity-limit")
    const { storage, installationId } = this.authority
    const login = {
      "chatgpt-subscription": storage.subscriptionLogin,
      "grok-subscription": storage.grokSubscriptionLogin,
    }[provider]
    let sent = false
    try {
      return await login.withSession(
        installationId,
        async (session) => {
          const { setup } = authorizeSource(this.authority, this.job)
          const destination = subscriptionDestination(provider, installationId, session.state)
          if (!sameSubscriptionDestination(destination ?? undefined, setup.analysis.destination))
            throw new ProviderError("subscription-connection-changed")
          if (
            request.model !== setup.analysis.model ||
            !session.state.models.some((model) => model.model === request.model)
          )
            throw new ProviderError("unsupported-model")
          validateModel(provider, request.model, request.settings)
          if (localRequestBytes(provider, request) > 32000) throw new ProviderError("input-limit")
          const revoked = new AbortController()
          const signal = AbortSignal.any([request.signal, revoked.signal])
          const guard = setInterval(() => {
            if (!session.rpc.active) {
              revoked.abort()
              return
            }
            const current = storage.execution.getJob(this.job.id)
            if (
              storage.sources.getGrant(this.job.grant.id)?.kind !== "active" ||
              current?.state !== "running" ||
              current.cancellationRequested
            ) {
              revoked.abort()
              session.rpc.stop()
            }
          }, 100)
          guard.unref()
          try {
            sent = true
            const input = { ...request, signal }
            const authorize = () => {
              if (!session.rpc.profileAllowed()) throw new ProviderError("subscription-unverified")
              if (session.rpc.clientRequestRejected)
                throw new ProviderError("subscription-unverified")
              authorizeSource(this.authority, this.job)
              const current = storage.execution.getJob(this.job.id)
              if (current?.state !== "running" || current.cancellationRequested || signal.aborted)
                throw new ProviderError("unauthorized")
            }
            let receipt: ProviderReceipt
            switch (provider) {
              case "chatgpt-subscription":
                receipt = await dispatchLocalCodex(session, input, {
                  authorize,
                  binding: localRequestBinding(input, {
                    setupId: setup.id,
                    grantId: this.job.grant.id,
                    jobId: this.job.id,
                    destination,
                    capacityId: approved.capacity.id,
                  }),
                  maxFrameBytes: Math.min(32000, approved.capacity.maxRequestBytes),
                })
                break
              case "grok-subscription":
                receipt = await dispatchLocalGrok(session, input, authorize)
                break
              default:
                return assertNever(provider)
            }
            authorizeSource(this.authority, this.job)
            return receipt
          } finally {
            clearInterval(guard)
          }
        },
        true,
      )
    } catch (error) {
      if (error instanceof SubscriptionLoginError || error instanceof z.ZodError)
        throw new ProviderError(sent ? "outcome-unknown" : "subscription-unverified")
      throw error
    }
  }
}
function assertNever(value: never): never {
  throw new TypeError(`Unknown local provider: ${value}`)
}
