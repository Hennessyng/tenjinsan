import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SummaryView } from "./client.ts"

function identified(values: readonly string[]) {
  const occurrences = new Map<string, number>()
  return values.map((text) => {
    const occurrence = (occurrences.get(text) ?? 0) + 1
    occurrences.set(text, occurrence)
    return { id: `${text}:${occurrence}`, text }
  })
}

export function SummaryDocument({ value }: { readonly value: SummaryView }) {
  const { t } = useLanguage()
  if (value.job?.state !== "completed" || !value.output) return null
  const output = value.output
  return (
    <article aria-labelledby="summary-content">
      <h2 id="summary-content" tabIndex={-1}>
        {t("summary.summary")}
      </h2>
      <p lang="und">{output.summary}</p>
      <h2>{t("summary.ideas")}</h2>
      <ul lang="und">
        {identified(output.keyIdeas).map((idea) => (
          <li key={idea.id}>{idea.text}</li>
        ))}
      </ul>
      <h2>{t("summary.qualifications")}</h2>
      {output.qualifications.length ? (
        <ul lang="und">
          {identified(output.qualifications).map((qualification) => (
            <li key={qualification.id}>{qualification.text}</li>
          ))}
        </ul>
      ) : (
        <p>{t("summary.noQualifications")}</p>
      )}
      <h2>{t("summary.coverage")}</h2>
      <p>{t("summary.coverageNote")}</p>
      <p lang="und">{output.coverage}</p>
    </article>
  )
}
