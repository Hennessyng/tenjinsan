import {
  LOCAL_CHATGPT_INFERENCE_POLICY,
  type LocalSubscriptionSession,
  type SubscriptionModelAccess,
  sameSubscriptionDestination,
  subscriptionDestination,
} from "@reading-studio/contracts"
import { ProviderReceipt } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"

export function chatGPTModels(
  storage: Storage,
  identity: { readonly ownerId: string; readonly installationId: string },
  state: LocalSubscriptionSession,
) {
  const current = subscriptionDestination("chatgpt-subscription", identity.installationId, state)
  const observations = new Map<
    string,
    { readonly at: string; readonly access: SubscriptionModelAccess }
  >()
  if (current)
    for (const job of storage.execution.listOwnerJobs(identity.ownerId)) {
      if (
        job.provider !== "chatgpt-subscription" ||
        job.grant.installationId !== identity.installationId ||
        !sameSubscriptionDestination(job.grant.destination, current) ||
        !state.models.some((model) => model.model === job.model)
      )
        continue
      const setup = storage.sources.getSetup(job.setupRevisionId)
      if (
        setup?.analysis.processing?.inferencePolicyVersion !== LOCAL_CHATGPT_INFERENCE_POLICY ||
        setup.analysis.model !== job.model ||
        !sameSubscriptionDestination(setup.analysis.destination, current)
      )
        continue
      for (const attempt of storage.execution.listAttempts(job.runId)) {
        if (attempt.state !== "response-received") continue
        const bytes = storage.execution.getAttemptReceipt(attempt.id)
        if (!bytes) continue
        let body: unknown
        try {
          body = JSON.parse(new TextDecoder().decode(bytes))
        } catch (error) {
          if (error instanceof SyntaxError) continue
          throw error
        }
        const parsed = ProviderReceipt.safeParse(body)
        if (!parsed.success || !parsed.data.outputFormat) continue
        const previous = observations.get(job.model)
        if (previous && previous.at > attempt.receivedAt) continue
        observations.set(job.model, {
          at: attempt.receivedAt,
          access:
            parsed.data.kind === "output"
              ? { kind: "observed-inference", requestId: job.id }
              : { kind: "execution-unavailable", requestId: job.id, reason: parsed.data.code },
        })
      }
    }
  return state.models.map((model) => ({
    ...model,
    access: observations.get(model.model)?.access ?? { kind: "listed-unverified" as const },
  }))
}
