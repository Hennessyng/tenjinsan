import type { SubscriptionModelAccess } from "@reading-studio/contracts/subscriptions"
import { useLanguage } from "../i18n/LanguageProvider.tsx"

export function ModelAccessNotice({
  access,
}: {
  readonly access?: SubscriptionModelAccess | undefined
}) {
  const { t } = useLanguage()
  const observation = access ?? { kind: "listed-unverified" as const }
  switch (observation.kind) {
    case "listed-unverified":
      return <p data-model-access={observation.kind}>{t("subscription.access.listed")}</p>
    case "observed-inference":
      return (
        <p data-model-access={observation.kind}>
          {t("subscription.access.observed")} <code>{observation.requestId}</code>.{" "}
          {t("subscription.access.notGuarantee")}
        </p>
      )
    case "execution-unavailable":
      return (
        <p role="status" data-model-access={observation.kind}>
          {t("subscription.access.unavailable")} <code>{observation.requestId}</code> ·{" "}
          <code>{observation.reason}</code>. {t("subscription.access.notGuarantee")}
        </p>
      )
    default: {
      const unreachable: never = observation
      throw new TypeError(`Unknown access observation: ${unreachable}`)
    }
  }
}
