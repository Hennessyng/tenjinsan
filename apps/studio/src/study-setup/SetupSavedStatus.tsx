import type { ReactElement } from "react"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SavedSetupDecision } from "./client.ts"

export function SetupSavedStatus({
  value,
  onResume,
  busy,
}: {
  readonly value: SavedSetupDecision & { readonly progressUrl: string }
  readonly onResume: () => void
  readonly busy: boolean
}): ReactElement {
  const { t } = useLanguage()
  return (
    <>
      {value.reviewRequired && (
        <p role="status">
          {t("setup.exclusive.history")}{" "}
          <a href={value.reviewUrl ?? "/sources"}>{t("setup.exclusive.rereview")}</a>
        </p>
      )}
      {value.schedulingFailure && (
        <p role="alert">{t("setup.schedulingBlocked", { code: value.schedulingFailure })}</p>
      )}
      <p role="status" data-analysis-progress={value.analysisProgress}>
        {value.terminal === "verified-analysis"
          ? t("setup.verifiedAnalysis")
          : t(`setup.progress.${value.analysisProgress}`)}
      </p>
      <p data-grant={value.grantId}>{t("setup.consentSaved")}</p>
      <p>
        <a href={value.progressUrl}>{t("setup.viewProgress")}</a>
      </p>
      {value.canResume && !value.reviewRequired && (
        <button type="button" disabled={busy} onClick={onResume}>
          {t("setup.resumeScheduling")}
        </button>
      )}
      {!value.purpose && value.analysisProgress === "questions-ready" && (
        <a href={value.questionsUrl ?? "/interviews"}>{t("setup.openQuestions")}</a>
      )}
    </>
  )
}
