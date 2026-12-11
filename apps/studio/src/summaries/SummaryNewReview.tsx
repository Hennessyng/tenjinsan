import type { SubscriptionSnapshot } from "@reading-studio/contracts/subscriptions"
import { useCallback, useEffect, useRef, useState } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { captureEditSave, commitRoomNavigation } from "../library/useUnsavedEdits.ts"
import { sourceCommand } from "../source-viewer/client.ts"
import { SubscriptionConnections } from "../study-setup/SubscriptionConnections.tsx"
import { type SummaryIndex, SummaryView, summaryErrorKey } from "./client.ts"

export function SummaryNewReview({
  value,
  studyId,
}: {
  readonly value: SummaryIndex
  readonly studyId: string
}) {
  const { t, locale } = useLanguage()
  const [study, setStudy] = useState(studyId)
  const [model, setModel] = useState("")
  const [models, setModels] = useState<
    SubscriptionSnapshot["connections"][number]["models"] | null
  >(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const alert = useRef<HTMLParagraphElement>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (message) alert.current?.focus()
  }, [message])
  const onCatalog = useCallback((snapshot: SubscriptionSnapshot) => {
    const connection = snapshot.connections.find((item) => item.provider === "chatgpt-subscription")
    const available =
      snapshot.deployment === "local" && connection?.canDispatch ? connection.models : []
    setModels(available)
    setModel((current) => (available.some((item) => item.model === current) ? current : ""))
  }, [])
  async function prepare() {
    if (active.current || !model || !study) return
    const controller = new AbortController()
    active.current = controller
    const saved = captureEditSave()
    setBusy(true)
    setMessage("")
    try {
      const created = await sourceCommand(
        `/api/summaries/${encodeURIComponent(value.normalization.id)}`,
        { studyId: study, model },
        SummaryView,
        controller.signal,
      )
      if (controller.signal.aborted) return
      saved()
      commitRoomNavigation(
        new URL(
          `/sources/${value.normalization.id}/summary/${encodeURIComponent(created.setupId)}?lang=${locale}`,
          location.href,
        ),
      )
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof Error)) throw error
      setMessage(t(summaryErrorKey(error)))
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return (
    <section aria-busy={busy}>
      <SubscriptionConnections onCatalog={onCatalog} />
      {message && (
        <p role="alert" ref={alert} tabIndex={-1}>
          {message}
        </p>
      )}
      {models !== null && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            event.currentTarget.querySelector<HTMLButtonElement>("button[type=submit]")?.focus()
            void prepare()
          }}
        >
          <label>
            {t("summary.study")}
            <select
              value={study}
              disabled={busy}
              onChange={(event) => setStudy(event.target.value)}
            >
              {value.studies.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("summary.model")}
            <select
              value={model}
              disabled={busy}
              required
              onChange={(event) => setModel(event.target.value)}
            >
              <option value="">{t("summary.chooseModel")}</option>
              {models.map((item) => (
                <option key={item.model} value={item.model}>
                  {item.label} · {item.model}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || !model || !study}>
            {t("summary.prepare")}
          </button>
        </form>
      )}
      {busy && <p role="status">{t("summary.preparing")}</p>}
    </section>
  )
}
