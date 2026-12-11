import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { ReadSourceLink } from "../library/ReadSourceLink.tsx"
import { Library } from "./client.ts"
import { useSource } from "./useSource.ts"

export function SourceLibrary() {
  const { t } = useLanguage()
  const state = useSource("/api/source-library", Library)
  if (state.kind === "loading")
    return (
      <p className="workspace-loading" role="status">
        {t("source.library.loading")}
      </p>
    )
  if (state.kind === "error") return <p role="alert">{t("source.library.error")}</p>
  const { documents, pending } = state.value
  return (
    <>
      <p className="eyebrow">{t("source.library.eyebrow")}</p>
      <h1>{t("source.library.title")}</h1>
      <p>{t("source.library.intro")}</p>
      {pending.length > 0 && (
        <section className="intake-status-paper" aria-labelledby="pending-imports-title">
          <h2 id="pending-imports-title">{t("source.library.pending.title")}</h2>
          <ul className="pending-imports">
            {pending.map((receipt) => (
              <li key={receipt.id}>
                <code>{receipt.id}</code>
                <p>{t("source.library.pending.bytes", { bytes: receipt.bytes })}</p>
                <div className="pending-import-status">
                  <strong className="intake-stamp">{t("source.library.pending.queued")}</strong>
                  <strong className="intake-stamp intake-stamp-waiting">
                    {t("source.library.pending.notReadable")}
                  </strong>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {documents.length === 0 ? (
        <p className="workspace-empty">{t("source.library.empty")}</p>
      ) : (
        <ul>
          {documents.map(({ edition, normalization }) => (
            <li key={normalization.id}>
              <ReadSourceLink revision={normalization.id}>{edition.title}</ReadSourceLink>
              <p>
                <ReadSourceLink revision={normalization.id} view="summary">
                  {t("summary.nav")}
                </ReadSourceLink>
              </p>
              <p>
                {t("source.library.coverage", {
                  coverage: t(
                    normalization.coverage === "complete"
                      ? "source.coverage.complete"
                      : "source.coverage.partial",
                  ),
                })}
              </p>
              <small>{t("source.library.revision", { id: normalization.id })}</small>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
