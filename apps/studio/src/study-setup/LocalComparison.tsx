import type { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { Comparison } from "./client.ts"

export function LocalComparison({ value }: { readonly value: z.infer<typeof Comparison> }) {
  const ja = useLanguage().locale === "ja"
  const number = (n: number) => n.toLocaleString(ja ? "ja-JP" : "en-US")
  const partial = value.coverage === "partial"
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
          <p>
            {ja
              ? `1回 ${number(value.ceiling)} バイトと仮定。分割ごとに整理と照合2回、全体で統合と照合を各1回。各処理の修正1回と後続12回を含みます。`
              : `Assumes ${number(value.ceiling)} bytes per window. Each window needs a map and two checks, plus one synthesis and one overall check per book. Includes one repair per task and 12 later attempts.`}
          </p>
          <p>
            {ja
              ? "指示文、画像復元、使用済みの枠は含みません。超過がなくても実行できるとは限りません。まとめる方式は比較専用です。"
              : "Excludes request overhead, image recovery and prior usage. Zero overage does not prove fit. Combined headings are for comparison only."}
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
