import { SourceSpan } from "@reading-studio/contracts/source"
import { useEffect, useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { sourceRequest } from "../source-viewer/client.ts"
import { BookDiscovery } from "./BookDiscovery.tsx"
import type { JobStatus } from "./client.ts"
import { ReadingDirection } from "./ReadingDirection.tsx"

const Result = z.strictObject({
  setupId: z.string(),
  normalizationId: z.string(),
  analysisId: z.string(),
  partCount: z.number().int().positive(),
  findings: z
    .array(
      z.strictObject({ id: z.string(), text: z.string(), sources: z.array(SourceSpan).min(1) }),
    )
    .min(1),
})

export function CheckedReader({ job }: { readonly job: JobStatus }) {
  const { t } = useLanguage()
  const { setupRevisionId: setup, sourceRevisionId: revision } = job
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<z.infer<typeof Result> | null | undefined>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const path = `/api/checked-summaries/${encodeURIComponent(revision)}/${encodeURIComponent(setup)}`
    void sourceRequest(path, Result, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return
        const matches =
          data.setupId === setup &&
          data.normalizationId === revision &&
          data.findings.every((finding) =>
            finding.sources.every((span) => span.normalizationRevisionId === revision),
          )
        setResult(matches ? data : null)
      },
      () => {
        if (!controller.signal.aborted) setResult(null)
      },
    )
    return () => controller.abort()
  }, [open, revision, setup])
  return (
    <details
      className="checked-reader"
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return
        setOpen(event.currentTarget.open)
        setResult(undefined)
      }}
    >
      <summary>{t("jobs.checked")}</summary>
      {open && result === undefined && <p role="status">{t("jobs.reading")}</p>}
      {open && result === null && <p role="alert">{t("jobs.blocked")}</p>}
      {open && result && (
        <>
          <p>{t("jobs.scope", { count: result.partCount })}</p>
          <ol>
            {result.findings.map((finding) => (
              <li key={finding.id}>
                <p dir="auto">{finding.text}</p>
                <details>
                  <summary>{t("jobs.passages", { count: finding.sources.length })}</summary>
                  {finding.sources.map((span) => (
                    <figure key={JSON.stringify(span)}>
                      <blockquote dir="auto">{span.originalFragment}</blockquote>
                      <figcaption>
                        {span.resourcePath} {span.pageLabel} ·{" "}
                        {t("jobs.offset", {
                          block: span.blockId,
                          start: span.start,
                          end: span.end,
                        })}
                      </figcaption>
                    </figure>
                  ))}
                </details>
              </li>
            ))}
          </ol>
          <ReadingDirection setup={setup} revision={revision} />
          <BookDiscovery setup={setup} />
        </>
      )}
    </details>
  )
}
