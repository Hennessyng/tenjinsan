import type {
  SubscriptionProvider,
  SubscriptionSnapshot,
} from "@reading-studio/contracts/subscriptions"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { ModelAccessNotice } from "./ModelAccessNotice.tsx"

const names = {
  "chatgpt-subscription": "ChatGPT",
  "claude-subscription": "Claude",
  "grok-subscription": "Grok",
} as const
export function ConnectionTicket({
  connection,
  deployment,
  busy,
  onAction,
}: {
  readonly connection: SubscriptionSnapshot["connections"][number]
  readonly deployment: SubscriptionSnapshot["deployment"]
  readonly busy: boolean
  readonly onAction: (
    provider: SubscriptionProvider,
    action: "connect" | "disconnect" | "refresh",
  ) => void
}) {
  const { t } = useLanguage()
  const managed =
    connection.provider === "chatgpt-subscription" && connection.route === "codex-app-server"
  const current = deployment === "local" && managed
  const legacy = !managed
  return (
    <section
      className="setup-codex-ticket"
      aria-labelledby={`subscription-${connection.provider}`}
      data-subscription-policy={legacy ? "legacy-read-only" : deployment}
    >
      <div className="setup-codex-ticket-heading">
        <h3 id={`subscription-${connection.provider}`}>{names[connection.provider]}</h3>
        <p className="setup-connection-stamp" role="status">
          {t(
            legacy
              ? "subscription.status.legacy-read-only"
              : deployment === "hosted"
                ? "subscription.status.local-only"
                : `subscription.status.${connection.status}`,
          )}
        </p>
      </div>
      <p>
        {t("subscription.candidate")}: <code>{connection.route}</code>
      </p>
      {!current && <p>{t(legacy ? "setup.exclusive.history" : "setup.exclusive.hosted")}</p>}
      {current && (
        <>
          <p>{t("subscription.catalog")}</p>
          {connection.billingRoute && <p>{t("subscription.billing")}</p>}
          {connection.account && (
            <p>
              {connection.account.email ?? t("subscription.accountUnknown")} ·{" "}
              {connection.account.planType}
            </p>
          )}
          {connection.catalog === "checked" && (
            <ul aria-label={t("subscription.offeredModels")}>
              {connection.models.map((model) => (
                <li key={model.model}>
                  {model.label} <code>{model.model}</code>
                  <ModelAccessNotice access={model.access} />
                </li>
              ))}
            </ul>
          )}
          {connection.authUrl && connection.status === "pending" && (
            <p>
              <a href={connection.authUrl} target="_blank" rel="noopener noreferrer">
                {t("subscription.continueLogin")}
              </a>
            </p>
          )}
          <details>
            <summary>{t("subscription.prerequisites")}</summary>
            <ul>
              {connection.blockers.map((blocker) => (
                <li key={blocker}>{t(`subscription.blocker.${blocker}`)}</li>
              ))}
            </ul>
          </details>
          <div className="setup-actions">
            <button
              type="button"
              disabled={
                busy ||
                !connection.canConnect ||
                connection.status === "pending" ||
                connection.status === "connected"
              }
              onClick={() => onAction("chatgpt-subscription", "connect")}
            >
              {t("subscription.connect", { provider: "ChatGPT" })}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction("chatgpt-subscription", "disconnect")}
            >
              {t("subscription.disconnect", { provider: "ChatGPT" })}
            </button>
            {connection.status === "connected" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAction("chatgpt-subscription", "refresh")}
              >
                {t("subscription.refreshAccount")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
