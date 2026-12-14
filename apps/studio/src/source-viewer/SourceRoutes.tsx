import type { ReactElement } from "react"
import { useContext, useEffect } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { LibraryFrameContext } from "../library/LibraryShell.tsx"
import { ReadSourceLink } from "../library/ReadSourceLink.tsx"
import { Reader } from "./client.ts"
import { SourceDetails, sourceLocation } from "./SourceDetails.tsx"
import { SourceLibrary } from "./SourceLibrary.tsx"
import { useSource } from "./useSource.ts"

const headingTags = ["p", "h1", "h2", "h3", "h4", "h5", "h6"] as const

export function SourceFrame({ children }: { readonly children: ReactElement }): ReactElement {
  const { t } = useLanguage()
  const libraryFrame = useContext(LibraryFrameContext)
  if (libraryFrame)
    return (
      <div className="source-app">
        <main id="reading" tabIndex={-1}>
          {children}
        </main>
      </div>
    )
  return (
    <div className="source-app">
      <header>
        <a href="/">READING STUDIO</a>
        <a href="/sources">{t("source.frame.sources")}</a>
        <a href="/imports">{t("source.frame.import")}</a>
        <a href="/interviews">{t("source.frame.interviews")}</a>
        <a href="/jobs">{t("source.frame.progress")}</a>
        <a href="#reading">{t("source.frame.skip")}</a>
      </header>
      <main id="reading" tabIndex={-1}>
        {children}
      </main>
      <footer>{t("source.frame.footer")}</footer>
    </div>
  )
}

function MissingSource(): ReactElement {
  const { t } = useLanguage()
  return (
    <hgroup className="workspace-error">
      <h1>{t("source.missing.title")}</h1>
      <p>{t("source.missing.body")}</p>
      <p>
        <a href="/sources">{t("source.missing.back")}</a>
      </p>
    </hgroup>
  )
}

function SourceReader({ revision }: { readonly revision: string }): ReactElement {
  const { t } = useLanguage()
  const query = new URLSearchParams(window.location.search)
  const setup = encodeURIComponent(query.get("setup") ?? "")
  const passage = encodeURIComponent(query.get("passage") ?? "")
  const ordinary = query.has("passage")
    ? `/api/discovery/${setup}?revision=${encodeURIComponent(revision)}&passage=${passage}`
    : `/api/source-reader/${encodeURIComponent(revision)}${window.location.search}`
  const path = query.has("anchor")
    ? `/api/checked-summaries/${encodeURIComponent(revision)}/${setup}${window.location.search}`
    : ordinary
  const state = useSource(path, Reader)
  useEffect(() => {
    if (state.kind !== "ready") return
    const resource = state.value.normalization.resources[state.value.chapter]
    const linked =
      resource?.status === "included"
        ? resource.blocks.find((block) => block.id === window.location.hash.slice(1))
        : undefined
    const target = state.value.span?.blockId ?? linked?.id ?? "chapter-title"
    document.getElementById(target)?.focus()
    document.getElementById(target)?.querySelector("mark")?.scrollIntoView({ block: "center" })
  }, [state])
  if (state.kind === "loading")
    return (
      <p className="workspace-loading" role="status">
        {t("source.reader.loading")}
      </p>
    )
  if (state.kind === "error") {
    if (state.status === 401) return <p role="alert">{t("source.reader.retry")}</p>
    if (state.status === 404) return <MissingSource />
    return <p role="alert">{t("source.reader.error")}</p>
  }
  const { edition, normalization, chapter, span } = state.value
  const resource = normalization.resources[chapter]
  const included = normalization.resources.filter((item) => item.status === "included")
  const base = `/sources/${normalization.id}`
  return (
    <>
      <p className="eyebrow">{t("source.reader.eyebrow")}</p>
      <h1>{edition.title}</h1>
      <p>
        <ReadSourceLink revision={normalization.id} view="summary">
          {t("summary.nav")}
        </ReadSourceLink>
      </p>
      <p>
        <a href={`${base}/setup`}>{t("source.reader.setup")}</a>
      </p>
      <p>
        {t("source.reader.status", {
          coverage: t(
            normalization.coverage === "complete"
              ? "source.coverage.complete"
              : "source.coverage.partial",
          ),
          included: included.length,
          total: normalization.resources.length,
        })}
      </p>
      <SourceDetails edition={edition} normalization={normalization} />
      <div className="reader">
        <nav aria-label={t("source.reader.chapters")}>
          <h2>{t("source.reader.contents")}</h2>
          <ol>
            {normalization.resources.map((item, index) => (
              <li key={item.path}>
                <a
                  href={`${base}?chapter=${index}`}
                  aria-current={index === chapter ? "page" : undefined}
                >
                  {t("source.reader.chapter", { n: index + 1 })}
                </a>
                <small>
                  {item.path} · {item.role}
                  {item.status === "excluded" ? ` · ${t("source.reader.excludedSuffix")}` : ""}
                </small>
              </li>
            ))}
          </ol>
        </nav>
        <article aria-labelledby="chapter-title">
          <h2 id="chapter-title" tabIndex={-1}>
            {t("source.reader.chapter", { n: chapter + 1 })}
          </h2>
          <p className="metadata">{resource?.path}</p>
          {resource?.status === "included" ? (
            resource.blocks.map((block) => {
              const Passage = headingTags.at(block.heading ?? 0) ?? "p"
              return (
                <Passage
                  id={block.id}
                  key={block.id}
                  tabIndex={-1}
                  style={{ whiteSpace: "pre-wrap" }}
                >
                  {span?.blockId === block.id ? (
                    <>
                      {block.text.slice(0, span.start)}
                      <mark>{block.text.slice(span.start, span.end)}</mark>
                      {block.text.slice(span.end)}
                    </>
                  ) : (
                    block.text
                  )}
                  <small>{sourceLocation(block, t)}</small>
                </Passage>
              )
            })
          ) : (
            <p className="workspace-empty">
              {t("source.reader.resourceExcluded", {
                reason:
                  resource?.status === "excluded"
                    ? resource.reason
                    : t("source.reader.reasonUnavailable"),
              })}
            </p>
          )}
        </article>
      </div>
    </>
  )
}

export function SourceRoutes(): ReactElement {
  const [, section, revision] = window.location.pathname.split("/")
  return (
    <SourceFrame>
      {section === "sources" && revision ? <SourceReader revision={revision} /> : <SourceLibrary />}
    </SourceFrame>
  )
}
