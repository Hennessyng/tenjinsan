import type { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { Comparison } from "./client.ts"

export function LocalComparison({ value }: { readonly value: z.infer<typeof Comparison> }) {
  const ja = useLanguage().locale === "ja"
  const number = (n: number) => n.toLocaleString(ja ? "ja-JP" : "en-US")
  const partial = value.coverage === "partial"
  const usage = value.usage
  return (
    <details className="setup local-comparison">
      <summary>
        {ja ? "本全体の処理量を比較" : "Compare whole-book estimates"}
        {partial && (ja ? " · 抽出漏れあり" : " · Incomplete source")}
      </summary>
      <p>
        {ja
          ? "抽出した本文だけの下限です。送信許可ではありません。送信時には別途、経路・容量・残りの利用枠を確認します。"
          : "Local minimum for all extracted text, not Send approval. Send separately checks the route, capacity and remaining allowance."}
      </p>
      {partial && (
        <p role="note">
          {ja
            ? `未解決の記録 ${value.omissions} 件。除外資料 ${value.excluded} 件、画像の出現 ${value.images} 回、本文の不一致 ${value.losses} 件。原文を確認してください。`
            : `${value.omissions} unresolved records. Excluded resources: ${value.excluded}. Image occurrences: ${value.images}. Text mismatches: ${value.losses}. Check the original before relying on these figures.`}
        </p>
      )}
      {usage ? (
        <section>
          <strong>{ja ? "同じ本の利用履歴" : "Across studies of this book"}</strong>
          <p>
            {ja
              ? `使用済み ${usage.spent} 回、保留枠 ${usage.held} 回。上限 ${usage.ceiling} 回まで最大 ${usage.headroom} 回です。`
              : `${usage.spent} spent · ${usage.held} held · at most ${usage.headroom} left against ${usage.ceiling}.`}
          </p>
          <p>
            {ja
              ? `処理中 ${usage.pending}、結果不明 ${usage.unknown}（判断待ち ${usage.awaitingOwner}）、使用量不明 ${usage.usageUnknown}。これらは重複加算しません。`
              : `Pending: ${usage.pending}. Unknown outcomes: ${usage.unknown} (${usage.awaitingOwner} awaiting you). Missing usage: ${usage.usageUnknown}. These overlap; don’t add them again.`}
          </p>
          {usage.sharedReserved !== null && (
            <p>
              {ja ? "共有枠の内数" : "Shared reservations already included"}: {usage.sharedReserved}
              {usage.restored && (ja ? " · 復元履歴のみ" : " · restored history only")}
            </p>
          )}
        </section>
      ) : (
        <p>{ja ? "利用履歴は未確認です。" : "Usage history unavailable."}</p>
      )}
      {value.kind === "minimum" ? (
        <>
          <table>
            <caption>
              {ja
                ? `${number(value.bytes)} バイト · ${number(value.groups)} 区分`
                : `${number(value.bytes)} text bytes · ${number(value.groups)} ${value.groups === 1 ? "group" : "groups"}`}
            </caption>
            <thead>
              <tr>
                <th scope="col">{ja ? "見出し" : "Headings"}</th>
                <th scope="col">{ja ? "分割数" : "Windows"}</th>
                <th scope="col">{ja ? "予約回数" : "Attempts"}</th>
                <th scope="col">{ja ? "64回超過分" : "Over 64"}</th>
              </tr>
            </thead>
            <tbody>
              {(["separate", "combined"] as const).map((key) => (
                <tr key={key}>
                  <th scope="row">
                    {key === "separate" ? (ja ? "個別" : "Separate") : ja ? "まとめる" : "Combined"}
                  </th>
                  <td>{number(value[key].windows)}</td>
                  <td>{number(value[key].attempts)}</td>
                  <td>{number(value[key].shortfall)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {usage && (
            <p>
              {ja
                ? "新規に開始する場合の最小不足回数（個別 / まとめる）"
                : "Minimum shortfall for a new run (separate / combined)"}
              : {Math.max(0, value.separate.attempts - usage.headroom)} /{" "}
              {Math.max(0, value.combined.attempts - usage.headroom)}
            </p>
          )}
          <section className="local-sizing">
            <strong>{ja ? "実測した入力 · ローカル JSON" : "Measured inputs · local JSON"}</strong>
            {value.envelopes ? (
              <>
                <p>
                  {ja
                    ? "指示文、スキーマ、エスケープ込み。各行は件数、最大バイト数、JSON 修正例の最大バイト数です。"
                    : "Includes instructions, schema and escaping. Each row shows count, largest input and largest example JSON repair in bytes."}
                </p>
                <ul>
                  {(["map", "omission", "findings"] as const).map((stage) => {
                    const row = value.envelopes?.[stage]
                    if (!row?.count) return null
                    const label = {
                      map: ja ? "整理" : "Maps",
                      omission: ja ? "漏れ確認例" : "Omission sample",
                      findings: ja ? "照合例" : "Findings sample",
                    }[stage]
                    return (
                      <li key={stage}>
                        {label}: {row.count} · {number(row.max)} B / {number(row.repairMax)} B
                        {(row.over > 0 || row.repairsOver > 0) &&
                          (ja ? " · 上限超過" : " · over limit")}
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : (
              <p>
                {ja
                  ? "測定可能な小規模プランがありません。"
                  : "No eligible small saved plan to measure."}
              </p>
            )}
            <p>
              {ja
                ? "セッションIDと通信枠は含みません。実際の照合・修正、統合、引用、後続処理、通信量、トークン数は未確定です。"
                : "Excludes session IDs and framing. Actual checks, repairs, synthesis, citations, later work, transport and tokens remain unknown."}
            </p>
          </section>
          <p>
            {ja
              ? `1回 ${number(value.ceiling)} バイトと仮定。分割ごとに整理と照合2回、全体で統合と照合を各1回。各処理の修正1回と後続12回を含みます。`
              : `Assumes ${number(value.ceiling)} bytes per window. Each window needs a map and two checks, plus one synthesis and one overall check per book. Includes one repair per task and 12 later attempts.`}
          </p>
          <p>
            {ja
              ? "表の下限は指示文、画像復元、使用済みの枠を含みません。超過がなくても実行できるとは限りません。まとめる方式は比較専用です。"
              : "Table minima exclude request overhead, recovery and prior usage. Zero overage does not prove fit. Combined headings are for comparison only."}
          </p>
        </>
      ) : (
        <p>
          {ja
            ? "本文がないか、比較の上限を超えています。"
            : "No text or too large to estimate locally."}
        </p>
      )}
    </details>
  )
}
