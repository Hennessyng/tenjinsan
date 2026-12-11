import { LOCAL_CHATGPT_INFERENCE_POLICY } from "@reading-studio/contracts/subscriptions"
import type { ReactElement } from "react"
import type { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SetupReview as ReviewSchema } from "./client.ts"
import { ModelAccessNotice } from "./ModelAccessNotice.tsx"
import { PreparationPlan } from "./PreparationPlan.tsx"
import { sendBlockedKey } from "./send-blocked.ts"
import { ToolManagedNotice } from "./ToolManagedNotice.tsx"

type Review = z.infer<typeof ReviewSchema>

export function SetupReview({
  value,
  onDecision,
  busy,
}: {
  readonly value: Review
  readonly onDecision: (decision: "send" | "revise" | "cancel") => void
  readonly busy: boolean
}): ReactElement {
  const { t } = useLanguage()
  const { setup, normalization, available } = value
  const observed = setup.analysis.destination?.observedAccount
  const evaluation = Boolean(value.preparation?.purpose)
  const current =
    setup.analysis.provider === "chatgpt-subscription" &&
    setup.analysis.processing?.inferencePolicyVersion === LOCAL_CHATGPT_INFERENCE_POLICY &&
    value.deployment === "local"
  const blockedKey = sendBlockedKey({ current, available, preparation: value.preparation })
  const sendReason = busy ? t("setup.sendingNote") : blockedKey ? t(blockedKey) : null
  return (
    <section className="setup" aria-busy={busy}>
      <p className="eyebrow">{t("setup.review.eyebrow")}</p>
      <h1>{t("setup.review")}</h1>
      {value.preparation?.purpose && <p role="status">{t("setup.analysisOnlyPurpose")}</p>}
      <h2>
        {setup.analysis.provider} / {setup.analysis.model}
      </h2>
      {!current && (
        <p role="status">
          {t("setup.exclusive.history")}{" "}
          <a href={value.reviewUrl ?? `/sources/${setup.analysis.normalizationRevisionId}/setup`}>
            {t("setup.exclusive.rereview")}
          </a>
        </p>
      )}
      {observed && (
        <dl className="subscription-observations setup-connection-details">
          <dt>{t("subscription.observedAccount")}</dt>
          <dd>{observed.email ?? observed.accountId ?? t("subscription.observationUnknown")}</dd>
          <dt>{t("subscription.observedWorkspace")}</dt>
          <dd>{observed.workspaceId ?? t("subscription.observationUnknown")}</dd>
          <dt>{t("subscription.observedPlan")}</dt>
          <dd>{observed.planType}</dd>
        </dl>
      )}
      <p data-consent-scope>
        {t(evaluation ? "setup.review.analysisOnlyScope" : "setup.review.scope", {
          scope: t(
            setup.analysis.scope.kind === "whole-document"
              ? "brief.scope.whole"
              : setup.analysis.scope.kind === "partial"
                ? "brief.scope.partial"
                : "brief.scope.main",
          ),
        })}
      </p>
      <h2>{t("setup.review.extraction")}</h2>
      <p>
        {t("setup.review.coverage", {
          coverage: t(
            normalization.coverage === "complete"
              ? "source.coverage.complete"
              : "source.coverage.partial",
          ),
        })}
      </p>
      <ul>
        {normalization.omissions?.map((item) => (
          <li key={`${item.path}-${item.reason}`}>
            {item.path} · {item.reason}
          </li>
        ))}
      </ul>
      <p>{t("setup.review.original")}</p>
      {value.preparation ? (
        <PreparationPlan value={value.preparation} />
      ) : (
        <p>{t("setup.review.windows")}</p>
      )}
      <h2>{t("setup.review.selected")}</h2>
      <ul data-selected>
        {setup.analysis.scope.selected.map((resource) => (
          <li key={resource.resourcePath}>
            {t("revision.blocks", { path: resource.resourcePath, count: resource.blockIds.length })}
          </li>
        ))}
      </ul>
      <h2>{t("setup.review.excluded")}</h2>
      <ul data-excluded>
        {normalization.resources
          .filter(
            (resource) =>
              !setup.analysis.scope.selected.some(
                (selection) => selection.resourcePath === resource.path,
              ),
          )
          .map((resource) => (
            <li key={resource.path}>
              {resource.path}
              {resource.status === "excluded"
                ? ` · ${t("setup.review.unavailable", { reason: resource.reason })}`
                : ""}
            </li>
          ))}
      </ul>
      {setup.analysis.provider === "chatgpt-subscription" ? (
        <ToolManagedNotice />
      ) : (
        <p>{t("setup.review.limits")}</p>
      )}
      <p>{t("setup.review.timeouts")}</p>
      {available && current ? (
        <ModelAccessNotice access={value.access} />
      ) : (
        <p role="status">{t("setup.review.providerUnavailable")}</p>
      )}
      <div className="setup-actions">
        {sendReason && (
          <p id="setup-send-reason" role="status">
            {sendReason}
          </p>
        )}
        <button
          type="button"
          disabled={Boolean(blockedKey) || busy}
          aria-describedby={sendReason ? "setup-send-reason" : undefined}
          onClick={() => onDecision("send")}
        >
          {t(busy ? "setup.sending" : "setup.send")}
        </button>
        {evaluation ? (
          <p>{t("setup.analysisOnlyImmutable")}</p>
        ) : (
          <button type="button" disabled={busy || !current} onClick={() => onDecision("revise")}>
            {t("brief.revise")}
          </button>
        )}
        <button type="button" disabled={busy || !current} onClick={() => onDecision("cancel")}>
          {t("setup.cancel")}
        </button>
      </div>
      {busy && <p role="status">{t("setup.sendingNote")}</p>}
      <p>
        <small>{t("setup.revision", { id: setup.id })}</small>
      </p>
    </section>
  )
}
