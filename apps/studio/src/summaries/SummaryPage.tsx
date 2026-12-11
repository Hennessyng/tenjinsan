import { useEffect, useRef } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { SummaryConsent } from "./SummaryConsent.tsx"
import { SummaryDocument } from "./SummaryDocument.tsx"
import { SummaryPolicy } from "./SummaryPolicy.tsx"
import { SummarySource } from "./SummarySource.tsx"
import { SummaryStatus } from "./SummaryStatus.tsx"
import { useSummaryActions } from "./useSummaryActions.ts"

export function SummaryPage({
  revision,
  setupId,
}: {
  readonly revision: string
  readonly setupId: string
}) {
  const { t, locale } = useLanguage()
  const endpoint = `/api/summaries/${encodeURIComponent(revision)}/${encodeURIComponent(setupId)}`
  const { state, busy, activity, message, reset, act } = useSummaryActions(endpoint)
  const heading = useRef<HTMLHeadingElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const initial = useRef(true)
  const stage = state.kind === "ready" ? (state.value.job?.state ?? "review") : state.kind
  useEffect(() => {
    if (stage === "loading" || stage === "error") return
    if (initial.current) {
      heading.current?.focus()
      initial.current = false
    } else status.current?.focus()
  }, [stage])
  useEffect(() => {
    if (message) alert.current?.focus()
  }, [message])
  if (state.kind === "loading") return <p role="status">{t("source.reader.loading")}</p>
  if (state.kind === "error")
    return (
      <section className="setup">
        <h1>{t("summary.nav")}</h1>
        <p role="alert">{t("summary.error.load")}</p>
        <a href={`/sources/${revision}/summary?lang=${locale}`}>{t("summary.back")}</a>
      </section>
    )
  const value = state.value
  return (
    <section className="setup" aria-busy={busy}>
      <p className="eyebrow">{t("summary.eyebrow")}</p>
      <h1 id="summary-heading" ref={heading} tabIndex={-1}>
        {value.edition.title}
      </h1>
      {value.job?.state === "completed" && value.output && (
        <p>
          <a href="#summary-content">{t("summary.read")}</a>
        </p>
      )}
      <p>
        <a href={`/sources/${revision}/summary?lang=${locale}`}>{t("summary.back")}</a>
      </p>
      <p>
        <a href={`/sources/${revision}?lang=${locale}`}>{t("summary.source")}</a>
      </p>
      {message && (
        <p role="alert" ref={alert} tabIndex={-1}>
          {t(message)}
        </p>
      )}
      {busy && (
        <p role="status">
          {t(
            activity === "send"
              ? "summary.sending"
              : activity === "cancel"
                ? "summary.stopping"
                : "summary.refreshing",
          )}
        </p>
      )}
      <SummaryDocument value={value} />
      <SummaryStatus
        key={value.job?.state}
        value={value}
        busy={busy}
        target={status}
        onRefresh={() => void act("refresh")}
        onCancel={() => void act("cancel")}
      />
      <SummarySource normalization={value.normalization} />
      {value.job ? (
        <details>
          <summary>{t("summary.limits")}</summary>
          <SummaryPolicy value={value} />
        </details>
      ) : (
        <SummaryConsent
          key={`${value.reviewBinding}:${reset}`}
          value={value}
          busy={busy}
          onSend={(consent) => void act("send", consent)}
        />
      )}
    </section>
  )
}
