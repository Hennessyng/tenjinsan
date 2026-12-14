import { useEffect, useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { sourceRequest } from "../source-viewer/client.ts"
import type { JobStatus } from "./client.ts"

const states = {
  complete: ["Mapped", "整理済み"],
  transmitted: ["Sent only", "送信済み"],
  uncertain: ["Uncertain", "結果不明"],
  failed: ["Failed", "失敗"],
  pending: ["Pending", "処理中"],
  unsent: ["Unsent", "未送信"],
}
const count = z.number().int().nonnegative()
const Snapshot = z.object({
  setup: z.string(),
  revision: z.string(),
  verified: z.boolean(),
  omissions: count,
  measured: z.object({ identity: z.string(), bytes: z.array(count) }),
  totals: z.object({ processed: count, included: count, uncertain: count, transmitted: count }),
  parts: z.array(
    z.object({
      id: z.string(),
      status: z.enum(["complete", "transmitted", "uncertain", "failed", "pending", "unsent"]),
      notes: z.array(z.string()),
      ranges: z.array(
        z.object({ resourcePath: z.string(), block: count.positive(), start: count, end: count }),
      ),
    }),
  ),
})

export function PrimaryProgress(props: {
  readonly job: JobStatus
  readonly jobs: readonly JobStatus[]
}) {
  const ja = useLanguage().locale === "ja"
  const [open, toggle] = useState(false)
  const [saved, show] = useState<z.infer<typeof Snapshot> | null>()
  const { setupRevisionId: setup, sourceRevisionId: revision } = props.job
  const version = props.jobs
    .filter((item) => item.setupRevisionId === setup && item.stage === "analysis")
    .map((item) => `${item.state}:${item.attempts}`)
    .join(",")
  useEffect(() => {
    if (!open || !version) return
    const controller = new AbortController()
    const { signal } = controller
    const path = `/api/reading-progress/${encodeURIComponent(revision)}/${encodeURIComponent(setup)}`
    void sourceRequest(path, Snapshot, signal).then(
      (data) => {
        if (!signal.aborted) show(data.setup === setup && data.revision === revision ? data : null)
      },
      () => {
        if (!signal.aborted) show(null)
      },
    )
    return () => controller.abort()
  }, [open, revision, setup, version])
  return (
    <details
      className="primary-progress"
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return
        toggle(event.currentTarget.open)
        show(undefined)
      }}
    >
      <summary>{ja ? "原文の処理範囲と下書き" : "Source coverage and draft notes"}</summary>
      {saved === null && <p role="status">{ja ? "現在の記録なし" : "No current record"}</p>}
      {saved && (
        <>
          <p data-verified={saved.verified}>
            <strong>
              {saved.totals.processed} / {saved.totals.included}
            </strong>{" "}
            {ja ? "抽出本文の整理済み範囲" : "included text mapped"} (UTF-16) ·{" "}
            {ja ? "送信開始" : "Dispatch started"}: {saved.totals.transmitted} ·{" "}
            {ja ? "結果不明" : "Uncertain"}: {saved.totals.uncertain} ·{" "}
            {ja ? "抽出漏れの件数" : "Recorded omissions"}: {saved.omissions}
          </p>
          <p>
            {saved.verified
              ? ja
                ? "統合結果の原文照合が完了しました。"
                : "Synthesis checks passed."
              : ja
                ? "統合結果は未確認です。"
                : "Synthesis not verified."}{" "}
            {ja ? "以下は下書きです。" : "Part notes are drafts, not verified findings."}
          </p>
          <p>
            {ja ? "計画" : "Plan"} · {saved.measured.identity.slice(0, 12)}
          </p>
          <ol>
            {saved.parts.map((part, i) => (
              <li key={part.id}>
                <strong>{states[part.status][ja ? 1 : 0]}</strong> · {saved.measured.bytes[i]} B
                {part.ranges.map((r) => (
                  <div key={`${r.resourcePath}:${r.block}:${r.start}`}>
                    {r.resourcePath} · {ja ? "ブロック" : "Block"} {r.block} [{r.start}, {r.end})
                  </div>
                ))}
                {part.notes.length > 0 && (
                  <details>
                    <summary>
                      {ja ? "下書き" : "Draft notes"} ({part.notes.length})
                    </summary>
                    {part.notes.map((text) => (
                      <blockquote key={text} dir="auto">
                        {text}
                      </blockquote>
                    ))}
                  </details>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </details>
  )
}
