import {
  type SubscriptionProvider,
  SubscriptionSnapshot,
} from "@reading-studio/contracts/subscriptions"
import { useCallback, useEffect, useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { SourceRequestError, sourceCommand, sourceRequest } from "../source-viewer/client.ts"
import { ConnectionTicket } from "./ConnectionTicket.tsx"

type State =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly snapshot: SubscriptionSnapshot }
export function SubscriptionConnections({
  onCatalog,
}: {
  readonly onCatalog?: (snapshot: SubscriptionSnapshot) => void
}) {
  const { t } = useLanguage()
  const [state, setState] = useState<State>({ kind: "loading" })
  const [busy, setBusy] = useState(false)
  const load = useCallback(async (controller: AbortController) => {
    try {
      const snapshot = await sourceRequest(
        "/api/subscription-connections",
        SubscriptionSnapshot,
        controller.signal,
      )
      if (!controller.signal.aborted) setState({ kind: "ready", snapshot })
    } catch (error) {
      if (controller.signal.aborted) return
      if (
        error instanceof SourceRequestError ||
        error instanceof z.ZodError ||
        error instanceof TypeError
      )
        setState({ kind: "failed" })
      else throw error
    }
  }, [])
  useEffect(() => {
    if (state.kind === "ready") onCatalog?.(state.snapshot)
  }, [state, onCatalog])
  useEffect(() => {
    if (
      state.kind !== "ready" ||
      state.snapshot.deployment !== "local" ||
      !state.snapshot.connections.some(
        (connection) =>
          connection.provider === "chatgpt-subscription" &&
          connection.route === "codex-app-server" &&
          connection.status === "pending",
      )
    )
      return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void load(controller)
    }, 1000)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [state, load])
  useEffect(() => {
    const controller = new AbortController()
    void load(controller)
    return () => controller.abort()
  }, [load])
  async function refresh(
    provider?: SubscriptionProvider,
    action: "connect" | "disconnect" | "refresh" = "disconnect",
  ) {
    if (
      provider &&
      (provider !== "chatgpt-subscription" ||
        state.kind !== "ready" ||
        state.snapshot.deployment !== "local")
    )
      return
    setBusy(true)
    try {
      const snapshot = provider
        ? await sourceCommand(
            `/api/subscription-connections/chatgpt-subscription/${action}`,
            {},
            SubscriptionSnapshot,
          )
        : await sourceRequest(
            "/api/subscription-connections",
            SubscriptionSnapshot,
            AbortSignal.timeout(10000),
          )
      setState({ kind: "ready", snapshot })
    } catch (error) {
      if (
        error instanceof SourceRequestError ||
        error instanceof z.ZodError ||
        error instanceof TypeError ||
        error instanceof DOMException
      )
        setState({ kind: "failed" })
      else throw error
    } finally {
      setBusy(false)
    }
  }
  function content() {
    switch (state.kind) {
      case "loading":
        return <p role="status">{t("subscription.loading")}</p>
      case "failed":
        return (
          <p role="alert" data-subscription-error="discovery-failed">
            {t("subscription.failed")}
          </p>
        )
      case "ready":
        return (
          <>
            <p>{t(`subscription.deployment.${state.snapshot.deployment}`)}</p>
            {state.snapshot.connections.map((connection) => (
              <ConnectionTicket
                key={connection.provider}
                connection={connection}
                deployment={state.snapshot.deployment}
                busy={busy}
                onAction={(provider, action) => {
                  void refresh(provider, action)
                }}
              />
            ))}
          </>
        )
      default: {
        const unreachable: never = state
        throw new TypeError(`Unknown connection state: ${unreachable}`)
      }
    }
  }
  return (
    <section className="setup-connection-slip" aria-labelledby="subscription-heading">
      <h2 id="subscription-heading">{t("subscription.title")}</h2>
      <p>{t("setup.exclusive.intro")}</p>
      <p>{t("subscription.access")}</p>
      {content()}
      <button
        type="button"
        disabled={busy || state.kind === "loading"}
        onClick={() => {
          void refresh()
        }}
      >
        {t("subscription.refresh")}
      </button>
      <p>{t("subscription.disconnectNote")}</p>
    </section>
  )
}
