import { useContext, useEffect, useRef, useState } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { SelectedLibraryStudy } from "../library/client.ts"
import { useSource } from "../source-viewer/useSource.ts"
import { SummaryIndex as IndexSchema } from "./client.ts"
import { SummaryNewReview } from "./SummaryNewReview.tsx"

export function SummaryIndex({ revision }: { readonly revision: string }) {
  const { t, locale } = useLanguage()
  const selected = useContext(SelectedLibraryStudy)
  const state = useSource(`/api/summaries/${encodeURIComponent(revision)}`, IndexSchema)
  const [creating, setCreating] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (state.kind === "ready") title.current?.focus()
  }, [state.kind])
  if (state.kind === "loading") return <p role="status">{t("source.reader.loading")}</p>
  if (state.kind === "error")
    return (
      <section className="setup">
        <h1>{t("summary.nav")}</h1>
        <p role="alert">{t("summary.error.load")}</p>
      </section>
    )
  const value = state.value
  const study =
    value.studies.find((item) => item.id === selected?.id)?.id ?? value.studies[0]?.id ?? ""
  return (
    <section className="setup">
      <p className="eyebrow">{t("summary.nav")}</p>
      <h1 ref={title} tabIndex={-1}>
        {value.edition.title}
      </h1>
      <p>{t("summary.intro")}</p>
      <p>
        <a href={`/sources/${revision}?lang=${locale}`}>{t("summary.source")}</a>
      </p>
      <h2>{t("summary.saved")}</h2>
      {value.summaries.length ? (
        <ul>
          {value.summaries.map((item) => (
            <li key={item.setupId}>
              <a
                href={`/sources/${revision}/summary/${encodeURIComponent(item.setupId)}?lang=${locale}`}
              >
                {t(item.state === "completed" ? "summary.openSaved" : "summary.openRequest")}
              </a>
              <p>
                {t(`summary.state.${item.state}`)} · <code>{item.model}</code> ·{" "}
                <code>{item.studyId}</code>
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("summary.empty")}</p>
      )}
      {creating ? (
        <SummaryNewReview value={value} studyId={study} />
      ) : (
        <button type="button" onClick={() => setCreating(true)}>
          {t("summary.new")}
        </button>
      )}
    </section>
  )
}
