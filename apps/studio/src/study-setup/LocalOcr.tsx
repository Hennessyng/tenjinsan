import { useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { SourceRequestError, sourceCommand } from "../source-viewer/client.ts"

const result = z.union([
  z.strictObject({
    status: z.literal("uncertain"),
    accepted: z.literal(false),
    text: z.string().min(1).max(2048),
  }),
  z.strictObject({ status: z.enum(["empty", "busy", "unavailable"]), accepted: z.literal(false) }),
])
type Language = "eng" | "jpn"
type Review = {
  language: Language
  value: z.infer<typeof result> | { status: "reading" | "invalid" | "stale" | "preview" | "failed" }
}
function failure(error: Error): Review["value"] {
  if (!(error instanceof SourceRequestError)) return { status: "failed" }
  if (error.status === 400) return { status: "invalid" }
  if (error.status === 503) return { status: "busy", accepted: false }
  if (error.status === 409 && error.code === "stale") return { status: "stale" }
  if (error.code === "preview-unavailable" || error.status === 404) return { status: "preview" }
  return { status: "failed" }
}
function message({ language, value }: Review, ja: boolean) {
  switch (value.status) {
    case "reading":
      return ja ? "この端末で読み取り中です。" : "Reading on this device…"
    case "busy":
      return ja
        ? "別の画像を処理中です。少し待って再試行してください。"
        : "Another image is being processed. Try again shortly."
    case "invalid":
      return ja
        ? "読み取りリクエストが無効です。ページを再読み込みしてください。"
        : "Invalid recognition request. Reload the page."
    case "stale":
      return ja
        ? "画像または確認内容が変更されました。最新の画像を開いてください。"
        : "The image or review has changed. Open the latest image."
    case "preview":
      return ja
        ? "画像のプレビューを利用できません。原図を確認してください。"
        : "The image preview is unavailable. Check the original."
    case "failed":
      return ja
        ? "読み取りに失敗しました。原図を確認してください。"
        : "Recognition failed. Check the original."
    case "empty":
      return ja
        ? "文字を読み取れませんでした。原図を確認してください。"
        : "No text was recognized. Check the image."
    case "unavailable":
      return ja
        ? `${language === "eng" ? "英語" : "日本語"}の読み取りは利用できません。原図を確認してください。`
        : `${language === "eng" ? "English" : "Japanese"} recognition is unavailable. Check the image.`
    case "uncertain":
      return ja
        ? "未確認の読み取り結果です。数字や単位を原図と照合してください。"
        : "Unverified text. Check numbers and units against the image."
  }
}

export function LocalOcr({
  path,
  ...target
}: {
  readonly path: string
  readonly order: number
  readonly expected: string
  readonly digest: string
}) {
  const ja = useLanguage().locale === "ja"
  const [review, show] = useState<Review>()
  const busy = review?.value.status === "reading"
  async function read(language: Language) {
    if (busy) return
    show({ language, value: { status: "reading" } })
    try {
      const value = await sourceCommand(path, { ...target, action: "ocr", language }, result)
      show({ language, value })
    } catch (error) {
      if (!(error instanceof Error)) throw error
      show({ language, value: failure(error) })
    }
  }
  return (
    <section>
      <p>
        {ja
          ? "文字認識はこの端末のみで行います。結果は保存、検索登録、送信されません。"
          : "Text recognition runs only on this device. Results aren’t saved, indexed or sent to a provider."}
      </p>
      <div className="setup-actions">
        <button type="button" disabled={busy} onClick={() => void read("eng")}>
          {ja ? "英語をローカルで読み取る" : "Read English locally"}
        </button>
        <button type="button" disabled={busy} onClick={() => void read("jpn")}>
          {ja ? "日本語をローカルで読み取る" : "Read Japanese locally"}
        </button>
      </div>
      <div role="status">{review && <p>{message(review, ja)}</p>}</div>
      {review?.value.status === "uncertain" && (
        <>
          <blockquote lang={review.language === "eng" ? "en" : "ja"} dir="auto">
            {review.value.text}
          </blockquote>
          <button type="button" onClick={() => show(undefined)}>
            {ja ? "読み取り結果を破棄" : "Discard text"}
          </button>
        </>
      )}
    </section>
  )
}
