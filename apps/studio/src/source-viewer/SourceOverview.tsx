import type { NormalizationRevision } from "@reading-studio/contracts/source"
import { useLanguage } from "../i18n/LanguageProvider.tsx"

export function SourceOverview({
  source,
  chapter,
  suffix,
  legacy,
}: {
  readonly source: NormalizationRevision
  readonly chapter: number
  readonly suffix: string
  readonly legacy: boolean
}) {
  const { t, locale } = useLanguage()
  const ja = locale === "ja"
  const title = ja ? "原文の概要" : "Source overview"
  const losses = new Map<string, string[]>()
  for (const { path, reason } of source.omissions ?? []) {
    const reasons = losses.get(path) ?? []
    reasons.push(reason)
    losses.set(path, reasons)
  }
  return (
    <nav id="source-overview" tabIndex={-1} aria-label={title}>
      <h2>{title}</h2>
      <p>
        {ja ? "原文を読むだけでは送信されません。" : "Reading here sends no text for analysis."}
      </p>
      <ol>
        {source.resources.map((item, index) => {
          const href = `/sources/${encodeURIComponent(source.id)}?chapter=${index}${suffix}`
          const blocks = item.status === "included" ? item.blocks : []
          const reasons = losses.get(item.path) ?? (item.status === "excluded" ? [item.reason] : [])
          return (
            <li key={item.path}>
              <a href={href} aria-current={index === chapter ? "page" : undefined}>
                {t(legacy ? "source.reader.chapter" : "source.reader.unit", { n: index + 1 })}
              </a>
              <small>
                {item.role === "supplementary"
                  ? ja
                    ? "補足"
                    : "Supplementary"
                  : ja
                    ? "本文"
                    : "Main"}
                {" · "}
                <bdi>{item.path}</bdi>
              </small>
              {reasons.length > 0 && (
                <p>
                  {ja ? "未取得" : "Omitted"}: {reasons.join(" · ")}
                  {reasons.includes("removed:img") &&
                    (ja ? "（画像の意味は未確認）" : " (image meaning unverified)")}
                </p>
              )}
              {blocks.map((block, position) => {
                if (!block.text) return null
                const id = encodeURIComponent(block.id)
                const excerpt = Array.from(block.text.slice(0, 48)).slice(0, 24).join("")
                return (
                  <div key={block.id}>
                    <small>
                      {block.heading ? `H${block.heading}` : ja ? "段落" : "Block"} {position + 1}
                    </small>
                    <a href={`${href}&target=${id}#${id}`} dir="auto">
                      {excerpt}
                      {excerpt.length < block.text.length ? "…" : ""}
                    </a>
                  </div>
                )
              })}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
