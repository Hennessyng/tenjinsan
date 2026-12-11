import {
  LocalSubscriptionProvider,
  type StudySetupRevision,
  subscriptionDestination,
} from "@reading-studio/contracts"
import type { Storage } from "@reading-studio/storage"
import { chatGPTModels } from "./subscription-model-access.ts"

export function subscriptionChoices(storage: Storage | undefined, ownerId: string, local: boolean) {
  const installation = storage?.sources.getInstallation(ownerId)
  if (!local || !storage || !installation) return []
  const login = storage.subscriptionLogin
  const state = login.status(installation)
  return state.status === "connected" &&
    state.catalog === "checked" &&
    login.canDispatch(installation)
    ? chatGPTModels(storage, { ownerId, installationId: installation }, state).map((model) => ({
        provider: "chatgpt-subscription" as const,
        model: model.model,
        label: `ChatGPT subscription / ${model.label}`,
        access: model.access,
      }))
    : []
}
export function selectedSubscription(
  storage: Storage | undefined,
  ownerId: string,
  provider: StudySetupRevision["analysis"]["provider"],
) {
  const parsed = LocalSubscriptionProvider.safeParse(provider)
  if (provider !== "chatgpt-subscription") return null
  const installation = storage?.sources.getInstallation(ownerId)
  if (!parsed.success || !storage || !installation) return null
  const login =
    parsed.data === "chatgpt-subscription"
      ? storage.subscriptionLogin
      : storage.grokSubscriptionLogin
  if (!login.canDispatch(installation)) return null
  return subscriptionDestination(parsed.data, installation, login.status(installation))
}
export async function refreshSubscription(
  storage: Storage | undefined,
  ownerId: string,
  provider: StudySetupRevision["analysis"]["provider"],
) {
  const parsed = LocalSubscriptionProvider.safeParse(provider)
  if (provider !== "chatgpt-subscription") return
  const installation = storage?.sources.getInstallation(ownerId)
  if (parsed.success && storage && installation) {
    const login =
      parsed.data === "chatgpt-subscription"
        ? storage.subscriptionLogin
        : storage.grokSubscriptionLogin
    if (!login.canDispatch(installation)) return
    await login.refresh(installation)
  }
}
