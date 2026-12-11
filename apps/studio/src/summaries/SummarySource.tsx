import type { NormalizationRevision } from "@reading-studio/contracts/source"
import { useLanguage } from "../i18n/LanguageProvider.tsx"

export function SummarySource({
  normalization,
}: {
  readonly normalization: NormalizationRevision
}) {
  const { t } = useLanguage()
  const included = normalization.resources.filter((resource) => resource.status === "included")
  const omissions = [
    ...new Map(
      [
        ...(normalization.omissions ?? []),
        ...normalization.resources.flatMap((resource) =>
          resource.status === "excluded" ? [{ path: resource.path, reason: resource.reason }] : [],
        ),
      ].map((item) => [`${item.path}:${item.reason}`, item]),
    ).values(),
  ]
  return (
    <section aria-labelledby="summary-scope">
      <h2 id="summary-scope">{t("summary.scope")}</h2>
      <p>
        {t("summary.scopeBody", {
          resources: included.length,
          blocks: included.reduce((sum, resource) => sum + resource.blocks.length, 0),
          coverage: t(
            normalization.coverage === "complete"
              ? "source.coverage.complete"
              : "source.coverage.partial",
          ),
        })}
      </p>
      <p>
        <code>{normalization.id}</code>
        <br />
        <code>{normalization.editionHash}</code>
      </p>
      <h3>{t("summary.omissions")}</h3>
      {omissions.length ? (
        <ul>
          {omissions.map((item) => (
            <li key={`${item.path}:${item.reason}`}>
              <code>{item.path}</code>
              <p>{item.reason}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("summary.noOmissions")}</p>
      )}
      <details>
        <summary>{t("summary.text")}</summary>
        {included.map((resource) => (
          <section key={resource.path}>
            <h3>{resource.path}</h3>
            {resource.blocks.map((block) => (
              <p key={block.id}>{block.text}</p>
            ))}
          </section>
        ))}
      </details>
    </section>
  )
}
