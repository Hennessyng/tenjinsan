import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SummaryView } from "./client.ts"

export function SummaryPolicy({ value }: { readonly value: SummaryView }) {
  const { t } = useLanguage()
  return (
    <section aria-labelledby="summary-limits">
      <h2 id="summary-limits">{t("summary.limits")}</h2>
      <p>
        <code>{value.policy.version}</code>
      </p>
      <p>
        {t("summary.limitRequest", {
          bytes: value.requestBytes,
          limit: value.policy.maxRequestBytes,
        })}
      </p>
      <p>
        {t("summary.limitResponse", {
          bytes: value.policy.maxCollectedResponseBytes,
          seconds: value.policy.timeoutMs / 1000,
          attempts: value.policy.maxAttempts,
        })}
      </p>
      <p>{t("summary.uncertainty")}</p>
    </section>
  )
}
