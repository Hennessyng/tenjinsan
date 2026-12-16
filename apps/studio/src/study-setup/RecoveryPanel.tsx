import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { captureEditSave } from "../library/useUnsavedEdits.ts"
import { SourceRequestError, sourceCommand } from "../source-viewer/client.ts"
import { FigurePreview, Preview } from "./FigurePreview.tsx"

export const Recovery = z.object({
  state: z.enum(["open", "paused", "superseded"]),
  hadGrant: z.boolean(),
  accepted: z.literal(false),
  busy: z.boolean(),
  revision: z.string(),
  assets: z.array(
    z.object({ order: z.number(), resource: z.string(), state: z.string(), text: z.string() }),
  ),
})

export function RecoveryPanel(props: {
  readonly value: z.infer<typeof Recovery>
  readonly endpoint: string
  readonly onChange: (value: z.infer<typeof Recovery>) => void
  readonly disabled: boolean
}) {
  const ja = useLanguage().locale === "ja"
  const [saving, wait] = useState(false)
  const [failed, fail] = useState(false)
  const value = props.value
  const url = new URL(props.endpoint, location.origin)
  const endpoint = `${url.pathname}/recovery${url.search}`
  const [preview, show] = useState<{
    readonly key: string
    readonly image: z.infer<typeof Preview> | null
    readonly busy?: boolean
  }>()
  const [loading, load] = useState(false)
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || props.disabled || value.busy || value.state === "superseded") return
    const params = new URLSearchParams(location.search)
    const order = Number(params.get("image"))
    if (
      params.get("expected") !== value.revision ||
      !value.assets.some((a) => a.order === order && a.state === "unreviewed")
    )
      return
    restored.current = true
    document.getElementById(`inspect-${order}`)?.click()
  }, [props.disabled, value])
  const key = (order: number) => `${endpoint}:${value.revision}:${order}`
  async function inspect(order: number) {
    load(true)
    show(undefined)
    try {
      const input = { action: "preview", order, expected: value.revision }
      show({ key: key(order), image: await sourceCommand(endpoint, input, Preview) })
    } catch (error) {
      if (!(error instanceof Error)) throw error
      show({
        key: key(order),
        image: null,
        busy: error instanceof SourceRequestError && error.status === 503,
      })
    } finally {
      load(false)
    }
  }
  const paused = value.state === "paused"
  async function change(
    input: { action: "note"; order: number; text: string } | { action: "resolve" | "abandon" },
  ) {
    const saved = captureEditSave()
    wait(true)
    try {
      const next = await sourceCommand(endpoint, { ...input, expected: value.revision }, Recovery)
      saved()
      props.onChange(next)
    } catch (error) {
      if (!(error instanceof Error)) throw error
      fail(true)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="setup recovery-panel">
      <h2>
        {paused
          ? ja
            ? "復元のため一時停止中"
            : "Paused for recovery"
          : ja
            ? "画像の確認"
            : "Image review"}
      </h2>
      {value.hadGrant && value.state !== "open" && (
        <p>
          {ja ? "以前の送信許可は使用できません。" : "A previous grant exists but cannot be used."}
        </p>
      )}
      {failed && (
        <p role="alert">
          {ja ? "再読み込みしてください。" : "Review unavailable. Reload this page."}
        </p>
      )}
      {value.state === "superseded" ? (
        <p>
          {ja ? "画像は未確認です。" : "Images remain unverified. "}
          <a href={`/sources/${encodeURIComponent(value.revision)}/setup?lang=${ja ? "ja" : "en"}`}>
            {ja ? "新しい設定を開始" : "Start fresh Setup"}
          </a>
        </p>
      ) : value.busy ? (
        <a href="/jobs">
          {ja
            ? "進行中の処理と結果が不明な試行を確認し、解決後に戻ってください。"
            : "Check Jobs for active work or unknown outcomes. Return after resolving them."}
        </a>
      ) : (
        <fieldset disabled={props.disabled || saving || failed || loading}>
          <legend>{ja ? "ローカルの確認メモ" : "Local review notes"}</legend>
          <p>
            {ja
              ? "保存するとこの版の送信は停止します。メモはバックアップに残ります。画像の承認や送信は行いません。"
              : "Saving pauses this edition and invalidates earlier grants. Notes remain in backups. No image is accepted or sent."}
          </p>
          {value.assets.map((asset) => (
            <form
              key={asset.order}
              onSubmit={(event) => {
                event.preventDefault()
                const text = new FormData(event.currentTarget).get("text")
                if (typeof text === "string")
                  void change({ action: "note", order: asset.order, text })
              }}
            >
              {asset.state === "unreviewed" ? (
                <button
                  id={`inspect-${asset.order}`}
                  type="button"
                  onClick={() => void inspect(asset.order)}
                >
                  {ja ? `画像 ${asset.order} を確認` : `Inspect image ${asset.order}`}
                </button>
              ) : (
                <p>
                  {asset.state === "unavailable"
                    ? ja
                      ? "画像が見つかりません。"
                      : "Image missing."
                    : ja
                      ? "この画像は表示できません。"
                      : "This image cannot be displayed."}
                  {ja
                    ? " 原本で確認してください。"
                    : " Check the original before drawing conclusions."}
                </p>
              )}
              {preview?.key === key(asset.order) &&
                (preview.image ? (
                  <FigurePreview
                    image={preview.image}
                    asset={asset}
                    endpoint={url}
                    expected={value.revision}
                  />
                ) : (
                  <p role="status">
                    {preview.busy
                      ? ja
                        ? "別の画像を処理中です。少し待ってからもう一度お試しください。"
                        : "Another preview is loading. Try again shortly."
                      : ja
                        ? "プレビューを表示できません。原本で確認してください。"
                        : "Preview unavailable. Check the original; meaning is unknown."}
                  </p>
                ))}
              <label>
                {ja ? "画像" : "Image"} {asset.order} · {asset.resource}
                <textarea name="text" required maxLength={4096} defaultValue={asset.text} />
              </label>
              <button type="submit">{ja ? "メモを保存" : "Save local note"}</button>
            </form>
          ))}
          {paused && (
            <div className="setup-actions">
              <p>
                {ja
                  ? "終了は確認済みの記録、中止は確認を打ち切った記録を残します。どちらもメモは旧設定の履歴にのみ残り、画像は未承認のままです。新しい設定が必要です。"
                  : "Finish records that you completed review. Abandon records that you stopped early. Both keep notes only in the old Setup history, leave images unverified and require fresh Setup."}
              </p>
              <button type="button" onClick={() => change({ action: "resolve" })}>
                {ja ? "確認を終了（画像は未承認）" : "Finish review without accepting images"}
              </button>
              <button type="button" onClick={() => change({ action: "abandon" })}>
                {ja ? "復元を中止" : "Abandon recovery"}
              </button>
            </div>
          )}
        </fieldset>
      )}
    </section>
  )
}
