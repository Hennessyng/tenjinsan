import { useState } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SummaryView } from "./client.ts"
import { SummaryPolicy } from "./SummaryPolicy.tsx"

export function SummaryConsent({
  value,
  busy,
  onSend,
}: {
  readonly value: SummaryView
  readonly busy: boolean
  readonly onSend: (consent: {
    readonly reviewBinding: string
    readonly acknowledgeLimits: boolean
    readonly acknowledgeOmissions: boolean
  }) => void
}) {
  const { t } = useLanguage()
  const [limits, setLimits] = useState(false)
  const [omissions, setOmissions] = useState(false)
  const destination = value.setup.analysis.destination
  const observed = destination.observedAccount
  return (
    <section aria-labelledby="summary-review">
      <h2 id="summary-review">{t("summary.review")}</h2>
      <p>{t("summary.route")}</p>
      <dl>
        <dt>{t("summary.study")}</dt>
        <dd>
          <code>{value.setup.studyId}</code>
        </dd>
        <dt>{t("summary.account")}</dt>
        <dd>
          <span>{observed?.email ?? t("summary.unrecorded")}</span>
          <br />
          <code>{observed?.accountId ?? t("summary.unrecorded")}</code>
        </dd>
        <dt>{t("summary.workspace")}</dt>
        <dd>
          <code>{destination.workspaceId ?? t("summary.unrecorded")}</code>
        </dd>
        <dt>{t("summary.destination")}</dt>
        <dd>
          <code>{destination.accountId}</code> · {destination.connectionRevision}
          <br />
          <code>{destination.installationId}</code>
        </dd>
        <dt>{t("summary.model")}</dt>
        <dd>
          <code>{value.setup.analysis.model}</code>
        </dd>
      </dl>
      <SummaryPolicy value={value} />
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (limits && (omissions || value.normalization.coverage === "complete"))
            onSend({
              reviewBinding: value.reviewBinding,
              acknowledgeLimits: limits,
              acknowledgeOmissions: omissions,
            })
        }}
      >
        <label>
          <input
            type="checkbox"
            checked={limits}
            disabled={busy}
            onChange={(event) => setLimits(event.target.checked)}
          />{" "}
          {t("summary.ackLimits")}
        </label>
        {value.normalization.coverage === "partial" && (
          <label>
            <input
              type="checkbox"
              checked={omissions}
              disabled={busy}
              onChange={(event) => setOmissions(event.target.checked)}
            />{" "}
            {t("summary.ackOmissions")}
          </label>
        )}
        <button
          type="submit"
          disabled={busy || !limits || (value.normalization.coverage === "partial" && !omissions)}
        >
          {t("summary.send")}
        </button>
      </form>
    </section>
  )
}
