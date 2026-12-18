import {
  type PreparationReview,
  preparationAllowanceParams,
  preparationReasonKey,
} from "@reading-studio/contracts/setup-progress"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { BatchedMaximum } from "./BatchedMaximum.tsx"
import { UnsentRanges } from "./UnsentRanges.tsx"

export function PreparationPlan({ value }: { readonly value: PreparationReview }) {
  const { t, locale } = useLanguage()
  const ja = locale === "ja"
  const { inventory, measured } = value
  return (
    <section aria-label={t("setup.preparation.title")}>
      <h2>{t("setup.preparation.title")}</h2>
      <p>{t("setup.preparation.flow")}</p>
      {value.verificationRoom && (
        <p data-verification-room-policy={value.verificationRoom.policy}>
          {t("setup.batched.roomPolicy", { bytes: value.verificationRoom.targetBytes })}
        </p>
      )}
      <p>{t("setup.preparation.parts", { groups: value.groupCount, parts: value.partCount })}</p>
      {inventory && (
        <details>
          <summary>{ja ? "原文の範囲と抽出漏れ" : "Primary ranges and omissions"}</summary>
          <p>
            {ja ? "抽出済み" : "Extracted"}: {inventory.recoveredUnits} ·{" "}
            {ja ? "確認範囲" : "Review scope"}: {inventory.includedUnits} ·{" "}
            {ja ? "計画済み" : "Planned"}: {inventory.plannedUnits} UTF-16 ·{" "}
            {ja ? "抽出漏れの件数" : "Recorded omissions"}: {inventory.recovery.length}
          </p>
          {measured && (
            <p>
              {ja ? "計画 · ローカルの要求サイズ" : "Plan · local map request sizes"} ·{" "}
              {measured.identity.slice(0, 12)}
            </p>
          )}
          <ol>
            {inventory.ranges.map((r) => (
              <li key={`${r.unit}:${r.block}:${r.start}`}>
                {ja ? "原文" : "Source"} {r.unit} · {ja ? "ブロック" : "Block"} {r.block} [{r.start}
                , {r.end}) · {ja ? "処理単位" : "Window"} {r.window}
                {measured && ` · ${measured.bytes[r.window - 1]} B`}
              </li>
            ))}
          </ol>
        </details>
      )}
      <p>{t("setup.preparation.allowance", preparationAllowanceParams(value.allowance))}</p>
      <p>{t("setup.preparation.uncertain")}</p>
      {value.batchedMaximum && (
        <BatchedMaximum value={value.batchedMaximum} analysisOnly={Boolean(value.purpose)} />
      )}
      {value.reason && <p role="status">{t(preparationReasonKey(value.reason))}</p>}
      {value.state === "blocked" && (
        <p>{t(value.purpose ? "setup.analysisOnlyBudget" : "setup.batched.windowBudget")}</p>
      )}
      {value.state === "blocked" && <UnsentRanges ranges={value.unsentRanges} />}
    </section>
  )
}
