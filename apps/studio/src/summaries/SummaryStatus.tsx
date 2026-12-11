import type { RefObject } from "react"
import { useState } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SummaryView } from "./client.ts"

export function SummaryStatus({
  value,
  busy,
  target,
  onRefresh,
  onCancel,
}: {
  readonly value: SummaryView
  readonly busy: boolean
  readonly target: RefObject<HTMLParagraphElement | null>
  readonly onRefresh: () => void
  readonly onCancel: () => void
}) {
  const { t } = useLanguage()
  const [ack, setAck] = useState(false)
  const job = value.job
  if (!job) return null
  const unknown = job.state === "paused" && job.reason === "outcome_unknown"
  const stoppable = job.state === "queued" || job.state === "running" || job.state === "paused"
  return (
    <section aria-labelledby="summary-progress">
      <h2 id="summary-progress">{t("summary.status")}</h2>
      <p id="summary-status" role="status" ref={target} tabIndex={-1}>
        {t(`summary.state.${job.state}`)}
      </p>
      {job.cancellationRequested && <p>{t("summary.cancelPending")}</p>}
      <p>{t("summary.attempts", { used: value.attempts, limit: value.policy.maxAttempts })}</p>
      <p>
        {job.usage.kind === "unknown"
          ? t("summary.usageUnknown")
          : value.usageReported
            ? t("summary.usageKnown", {
                input: job.usage.inputTokens,
                output: job.usage.outputTokens,
              })
            : t("summary.usageNone")}
      </p>
      {unknown && <p>{t("summary.unknown")}</p>}
      {value.failure && (
        <p role="alert">
          {t(
            value.failure === "malformed-output"
              ? "summary.error.invalid"
              : "summary.error.provider",
          )}{" "}
          <code>{value.failure}</code>
        </p>
      )}
      <button type="button" disabled={busy} onClick={onRefresh}>
        {t("summary.refresh")}
      </button>
      {stoppable && !job.cancellationRequested && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (ack) onCancel()
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={ack}
              disabled={busy}
              onChange={(event) => setAck(event.target.checked)}
            />{" "}
            {t("summary.ackStop")}
          </label>
          <button type="submit" disabled={busy || !ack}>
            {t(unknown ? "summary.stopUnknown" : "summary.cancel")}
          </button>
        </form>
      )}
      <p>
        <a href="/jobs">{t("summary.jobs")}</a>
      </p>
    </section>
  )
}
