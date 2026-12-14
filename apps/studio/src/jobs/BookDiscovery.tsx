import { useRef, useState } from "react"
import { z } from "zod"
import type { EvidenceAction } from "../evidence/client.ts"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { captureEditSave } from "../library/useUnsavedEdits.ts"
import { SourceRequestError, sourceCommand } from "../source-viewer/client.ts"
import { inspectPassage, useDiscoveryReturn } from "./discovery-return.ts"
import "./discovery.css"

const Passage = z.object({
  id: z.string(),
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
})
const Edge = z.object({
  type: z.enum(["defines", "supports", "qualifies", "contradicts"]),
  from: z.string(),
  to: z.string(),
  evidence: Passage,
})
const Response = z.object({
  index: z.string(),
  revision: z.string(),
  chapters: z.array(z.string()),
  coverage: z.enum(["complete", "partial"]),
  hits: z
    .array(
      Passage.extend({
        lexical: z.number(),
        definition: z.boolean(),
        qualification: z.boolean(),
        alias: z.string().optional(),
      }),
    )
    .optional(),
  next: z.number().nullable().optional(),
  total: z.number().optional(),
  offset: z.number().optional(),
  edges: z.array(Edge).optional(),
})
export type DiscoveryResult = z.infer<typeof Response>
const verbs = { defines: "定義", supports: "支持", qualifies: "限定", contradicts: "反論" }

type Props = {
  readonly setup: string
  readonly propose?: (action: Extract<EvidenceAction, { action: "propose-graph" }>) => Promise<void>
  readonly busy?: boolean
  readonly draft?: string
}

export function BookDiscovery({ setup, propose, busy: saving, draft }: Props) {
  const { locale } = useLanguage()
  const ja = locale === "ja"
  const [result, show] = useState<z.infer<typeof Response> | null>()
  const [busy, wait] = useState(false)
  const [query, edit] = useState("")
  const [restored, setRestored] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const count = result?.edges?.length ?? result?.total ?? 0
  const [seed, remember] = useState<string>()
  const paging = useRef(false)
  const restore = useDiscoveryReturn(setup, draft, (snapshot) => {
    setRestored(true)
    edit(snapshot.query)
    remember(snapshot.seed)
    show(snapshot.result)
  })
  const run = async (
    body:
      | { kind: "graph" }
      | { kind: "search"; query: string; offset?: number }
      | { kind: "related"; id: string; offset?: number },
  ) => {
    remember("id" in body ? body.id : undefined)
    paging.current = "offset" in body
    const submitted = captureEditSave()
    wait(true)
    show(undefined)
    const path = `/api/discovery/${encodeURIComponent(setup)}`
    await sourceCommand(path, body, Response).then(
      (response) => {
        submitted()
        show(response)
      },
      (error: unknown) => {
        setFailure(error instanceof SourceRequestError ? error.code : null)
        show(null)
      },
    )
    wait(false)
  }
  const passage = (row: z.infer<typeof Passage>) => {
    const chapter = result?.chapters.indexOf(row.resourcePath) ?? -1
    const base = `/sources/${encodeURIComponent(result?.revision ?? "")}?setup=${encodeURIComponent(setup)}`
    return (
      <>
        <blockquote dir="auto">{row.text}</blockquote>
        {chapter >= 0 && result && (
          <a
            ref={(link) => restore(link, row.id)}
            data-source-open
            href={`${base}&passage=${row.id}&lang=${locale}#${encodeURIComponent(row.blockId)}`}
            onClick={(event) => {
              if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                return
              event.preventDefault()
              inspectPassage(event.currentTarget, {
                setup,
                draft,
                result,
                query,
                seed,
                passage: row.id,
              })
            }}
          >
            {ja ? "原文を開く" : "Open original"} · {row.resourcePath} · {row.start}–{row.end}
          </a>
        )}
        <button type="button" disabled={busy} onClick={() => run({ kind: "related", id: row.id })}>
          {ja ? "関連する箇所" : "Find related"}
        </button>
      </>
    )
  }
  return (
    <details className="book-discovery">
      <summary>{ja ? "この本を検索" : "Explore this book"}</summary>
      <p>
        {ja
          ? "検索語は保存されず、AI にも送信されません。検索は読了に含まれません。関係の候補を開くと、候補と原文の抜粋がライブラリと今後のバックアップに保存されます。"
          : "Search terms aren’t saved or sent to AI. Searches don’t count as reading. Opening Candidate links saves the candidates and source excerpts in this library and future backups."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim() && !busy) void run({ kind: "search", query })
        }}
      >
        <label>
          {ja ? "語句を検索" : "Words or phrases"}
          <input
            key={restored ? "restored" : "initial"}
            type="search"
            maxLength={256}
            value={query}
            disabled={busy}
            autoComplete="off"
            onChange={(e) => {
              edit(e.target.value)
              show(undefined)
            }}
          />
        </label>
        <button type="submit" disabled={busy || !query.trim()}>
          {ja ? "検索" : "Search"}
        </button>
        <button type="button" disabled={busy} onClick={() => run({ kind: "graph" })}>
          {ja ? "関係の候補" : "Candidate links"}
        </button>
      </form>
      {busy && <p role="status">{ja ? "検索中…" : "Searching…"}</p>}
      {result === null && (
        <p role="alert">
          {failure === "local-index-busy"
            ? ja
              ? "別の本の索引を作成中です。少し待って再検索してください。"
              : "Another book is being indexed. Try again shortly."
            : failure === "local-index-unavailable"
              ? ja
                ? "索引を作成できません。1分待ってから再検索してください。"
                : "Index unavailable. Wait a minute before retrying."
              : ja
                ? "本を開き直してください。"
                : "Reopen the current book."}
        </p>
      )}
      {result && (
        <>
          <p role="status">
            {result.coverage === "partial" && (ja ? "一部のみ。" : "Partial source. ")}
            {result.edges &&
              (ja
                ? "未確認の関係。発言者も未確認です。"
                : "Unverified wording and attribution, not established relationships. ")}
            {ja ? `${count}件` : `${count} ${count === 1 ? "result" : "results"}`}
          </p>
          {result.hits && (
            <p>
              {ja
                ? "類似性は根拠や因果関係を示しません。"
                : "Similarity does not establish support or causation."}
            </p>
          )}
          <ol
            start={(result.offset ?? 0) + 1}
            tabIndex={-1}
            ref={(list) => {
              if (!list || !paging.current) return
              paging.current = false
              list.focus()
              list.scrollIntoView({ block: "start" })
            }}
          >
            {result.hits?.map((row) => (
              <li key={row.id}>
                <strong>
                  {row.lexical ? (ja ? "語句" : "Word match") : ja ? "文脈" : "Related context"}
                </strong>
                {row.alias &&
                  (ja ? ` · 本文の対訳候補: ${row.alias}` : ` · Book label: ${row.alias}`)}
                {row.definition && (ja ? " · 定義の候補" : " · Possible definition")}
                {row.qualification && (ja ? " · 例外の候補" : " · Possible exception")}
                {passage(row)}
              </li>
            ))}
            {result.edges?.map((edge) => (
              <li key={edge.evidence.id}>
                <strong>
                  {edge.from} → {ja ? verbs[edge.type] : edge.type} → {edge.to}
                </strong>
                {passage(edge.evidence)}
                {propose && (edge.type === "supports" || edge.type === "qualifies") && (
                  <form
                    key={draft}
                    onSubmit={(event) => {
                      event.preventDefault()
                      const data = new FormData(event.currentTarget)
                      const field = (name: string) => z.string().parse(data.get(name))
                      void propose({
                        action: "propose-graph",
                        passage: edge.evidence.id,
                        fromEn: field("fromEn"),
                        toEn: field("toEn"),
                        fromJa: field("fromJa"),
                        toJa: field("toJa"),
                        en: field("en"),
                        ja: field("ja"),
                      })
                    }}
                  >
                    <fieldset disabled={saving}>
                      <legend>
                        {ja
                          ? "引用と完全一致する箇所のみ。追加後、内容とプライバシーを再確認してください。"
                          : "Requires an exact lesson quotation. Adding a draft resets meaning and privacy reviews."}
                      </legend>
                      {[
                        ["fromEn", ja ? "起点（英語）" : "English source label"],
                        ["toEn", ja ? "終点（英語）" : "English target label"],
                        ["fromJa", ja ? "起点（日本語）" : "Japanese source label"],
                        ["toJa", ja ? "終点（日本語）" : "Japanese target label"],
                        ["en", ja ? "留意点（英語）" : "Qualification in English"],
                        ["ja", ja ? "留意点（日本語）" : "Qualification in Japanese"],
                      ].map(([name, title]) => (
                        <label key={name}>
                          {title}
                          <input name={name} required maxLength={120} />
                        </label>
                      ))}
                      <button type="submit">
                        {ja ? "確認用の図を提案" : "Propose diagram for review"}
                      </button>
                    </fieldset>
                  </form>
                )}
              </li>
            ))}
          </ol>
          {result.hits && count > 20 && (
            <nav aria-label={ja ? "検索結果" : "Result pages"}>
              {[Math.max(0, (result.offset ?? 0) - 20), result.next].map((offset, i) => (
                <button
                  key={i === 0 ? "back" : "next"}
                  type="button"
                  disabled={busy || offset == null || offset === result.offset}
                  onClick={() => {
                    if (offset == null) return
                    if (seed) void run({ kind: "related", id: seed, offset })
                    else void run({ kind: "search", query, offset })
                  }}
                >
                  {i === 0 ? (ja ? "前へ" : "Previous results") : ja ? "次へ" : "Next results"}
                </button>
              ))}
            </nav>
          )}
        </>
      )}
    </details>
  )
}
