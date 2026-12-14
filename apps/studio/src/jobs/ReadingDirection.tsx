import { useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { captureEditSave } from "../library/useUnsavedEdits.ts"
import { sourceCommand } from "../source-viewer/client.ts"

const Choice = z.enum(["order", "compare", "unsure", "skip", "general"])
const State = z.object({
  binding: z.string(),
  registry: z.record(Choice, z.object({ en: z.string(), ja: z.string() })),
  choice: Choice.nullable(),
  custom: z.string().nullable(),
  step: z.enum(["choose", "outcome", "wait"]),
  view: z
    .object({
      kind: z.enum(["sequence", "comparison"]),
      question: z.object({ en: z.string(), ja: z.string() }),
      passages: z.array(z.object({ anchor: z.string(), chapter: z.number(), text: z.string() })),
    })
    .nullable(),
  lastDecision: z.enum(["save", "review", "decline", "revoke"]).nullable(),
  route: z.array(z.number().int().nonnegative()),
  transmission: z.literal("not-sent"),
  preview: z.object({ selected: z.tuple([Choice]) }).nullable(),
})

export function ReadingDirection(props: { readonly setup: string; readonly revision: string }) {
  const { locale } = useLanguage()
  const ja = locale === "ja"
  const [state, setState] = useState<z.infer<typeof State> | null>()
  const [busy, wait] = useState(false)
  const [opt, select] = useState(false)
  const revision = encodeURIComponent(props.revision)
  const path = `/api/checked-summaries/${revision}/${encodeURIComponent(props.setup)}`
  const update = async (body: unknown, saved?: () => void) => {
    wait(true)
    select(false)
    await sourceCommand(path, body, State).then(
      (next) => {
        saved?.()
        setState(next)
      },
      () => setState(null),
    )
    wait(false)
  }
  const choice = state?.choice
  const ordinals = new Map(
    state?.route
      .slice()
      .sort((a, b) => a - b)
      .map((chapter, i) => [chapter, i + 1] as const),
  )
  const prompt =
    state?.step === "outcome"
      ? ja
        ? "読んだ後、何を理解したいですか？"
        : "What do you hope to understand after reading?"
      : ja
        ? "どのように読みますか？"
        : "How would you like to read?"
  const options = Choice.options.filter((id) =>
    state?.step === "wait" ? id !== "unsure" && id !== "skip" : true,
  )
  return (
    <details
      className="reading-direction"
      onToggle={(e) => {
        select(false)
        if (e.currentTarget.open) void update({ kind: "open" })
        else setState(undefined)
      }}
    >
      <summary>{ja ? "読み方を選ぶ" : "Choose a reading route"}</summary>
      {busy && <p role="status">{ja ? "更新中…" : "Updating…"}</p>}
      {state === null && (
        <p role="alert">{ja ? "閉じて開き直してください。" : "Close and reopen to refresh."}</p>
      )}
      {state && (
        <>
          <fieldset disabled={busy}>
            <legend>{prompt}</legend>
            {options.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={choice === id}
                onClick={() => update({ kind: "save", choice: id, binding: state.binding })}
              >
                {state.registry[id][locale]}
              </button>
            ))}
          </fieldset>
          {choice && (
            <p role="status">
              {ja ? "保存済み" : "Saved locally"} · {state.registry[choice][locale]}
            </p>
          )}
          {state.step === "wait" && (
            <p>{ja ? "全体を通して読むか、後で選べます。" : "Choose the general route or wait."}</p>
          )}
          <form
            key={state.binding}
            onSubmit={(event) => {
              event.preventDefault()
              const text = new FormData(event.currentTarget).get("answer")
              if (typeof text === "string" && text.trim())
                void update({ kind: "custom", binding: state.binding, text }, captureEditSave())
            }}
          >
            <label>
              {ja
                ? "自由記述 · ライブラリとバックアップに保存。AI には送信しません。"
                : "Your words · saved in this library and backups, never sent to AI."}
              <textarea name="answer" required maxLength={1000} disabled={busy} />
            </label>
            <button type="submit" disabled={busy}>
              {ja ? "自分の言葉で保存" : "Save my wording"}
            </button>
          </form>
          {state.custom && (
            <p data-custom-answer="true" dir="auto">
              {ja ? "保存済み · 読み方は未選択" : "Saved · no route inferred"}: {state.custom}
            </p>
          )}
          {state.route.length > 0 && (
            <nav aria-label={ja ? "読む順番" : "Reading order"}>
              {state.route.map((i) => (
                <a key={i} href={`/sources/${revision}?chapter=${i}&lang=${locale}`}>
                  {ja ? `第${ordinals.get(i)}部` : `Part ${ordinals.get(i)}`}
                </a>
              ))}
            </nav>
          )}
          {state.view && (
            <figure data-reading-view={state.view.kind}>
              <figcaption>
                <strong>{ja ? "原文を読むための問い" : "Reading prompt"}</strong>
                <p>{state.view.question[locale]}</p>
              </figcaption>
              <ol>
                {state.view.passages.map((passage) => (
                  <li key={passage.anchor}>
                    <blockquote dir="auto">{passage.text}</blockquote>
                    <a
                      href={`/sources/${revision}?lang=${locale}&setup=${encodeURIComponent(props.setup)}&anchor=${passage.anchor}&binding=${state.binding}`}
                    >
                      {ja ? "原文を開く" : "Open original"} · {ordinals.get(passage.chapter)}
                    </a>
                  </li>
                ))}
              </ol>
            </figure>
          )}
          {state.view && (choice === "compare" || choice === "order") && (
            <fieldset disabled={busy}>
              <legend>
                {ja
                  ? "次の質問用の確認のみ · 外部送信なし"
                  : "Next question · local preview only, no recipient"}
              </legend>
              <label>
                <input type="checkbox" checked={opt} onChange={(e) => select(e.target.checked)} />
                {ja ? "この選択だけを確認" : "Review only this selection"}:{" "}
                {state.registry[choice][locale]}
              </label>
              <button
                type="button"
                disabled={!opt}
                onClick={() =>
                  update({
                    kind: "review",
                    binding: state.binding,
                    selected: [choice],
                    affirmative: true,
                  })
                }
              >
                {ja ? "送信内容を確認" : "Preview selection"}
              </button>
              <button
                type="button"
                onClick={() => update({ kind: "decline", binding: state.binding })}
              >
                {ja ? "共有しない" : "Decline"}
              </button>
              <button
                type="button"
                onClick={() => update({ kind: "revoke", binding: state.binding })}
              >
                {ja ? "取り消す" : "Revoke"}
              </button>
              {state.preview && (
                <output>
                  {ja ? "未送信" : "Not sent"} · {state.registry[state.preview.selected[0]][locale]}
                </output>
              )}
              {state.lastDecision === "review" && !state.preview && (
                <p role="status">
                  {ja
                    ? "前回の確認はローカルのみです。送信も許可もありません。再確認には選択が必要です。"
                    : "Previously previewed locally. Nothing was sent or authorized. Select again to preview."}
                </p>
              )}
              {state.lastDecision === "revoke" && (
                <p role="status">
                  {ja
                    ? "確認を取り消しました。読み方は保存済みです。送信も許可もありません。"
                    : "Preview revoked. Your route stays saved. Nothing was sent or authorized."}
                </p>
              )}
              {state.lastDecision === "decline" && (
                <p role="status">
                  {ja
                    ? "共有を辞退しました。読み方は保存済みです。送信も許可もありません。"
                    : "Sharing declined. Your route stays saved. Nothing was sent or authorized."}
                </p>
              )}
            </fieldset>
          )}
        </>
      )}
    </details>
  )
}
