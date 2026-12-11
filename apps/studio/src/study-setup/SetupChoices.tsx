import { wholeBookScope } from "@reading-studio/contracts/source-scope"
import type { SubscriptionSnapshot } from "@reading-studio/contracts/subscriptions"
import type { FormEvent, ReactElement } from "react"
import { useCallback, useState } from "react"
import type { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import type { SetupChoices as ChoicesSchema, SetupSelection } from "./client.ts"
import { ModelAccessNotice } from "./ModelAccessNotice.tsx"
import { SubscriptionConnections } from "./SubscriptionConnections.tsx"

type Choices = z.infer<typeof ChoicesSchema>
const choiceKey = (choice: Choices["choices"][number]) => `${choice.provider}/${choice.model}`

export function SetupChoices({
  value,
  onSubmit,
  busy,
}: {
  readonly value: Choices
  readonly onSubmit: (selection: SetupSelection) => void
  readonly busy: boolean
}): ReactElement {
  const { t } = useLanguage()
  const { normalization } = value
  const initial = value.choices.filter((choice) => choice.provider === "chatgpt-subscription")
  const [choices, setChoices] = useState<Choices["choices"]>([])
  const [selection, setSelection] = useState(initial[0] ? choiceKey(initial[0]) : "")
  const updateCatalog = useCallback((snapshot: SubscriptionSnapshot) => {
    const next =
      snapshot.deployment === "local"
        ? snapshot.connections.flatMap((connection) =>
            connection.provider === "chatgpt-subscription" &&
            connection.route === "codex-app-server" &&
            connection.status === "connected" &&
            connection.catalog === "checked" &&
            connection.canDispatch
              ? connection.models.map((model) => ({
                  provider: connection.provider,
                  model: model.model,
                  label: `ChatGPT subscription / ${model.label}`,
                  access: model.access,
                }))
              : [],
          )
        : []
    setChoices(next)
    setSelection((previous) =>
      next.some((choice) => choiceKey(choice) === previous) ? previous : "",
    )
  }, [])
  const selected = choices.find((choice) => choiceKey(choice) === selection)
  const extracted = wholeBookScope(normalization) !== null
  const legacy = value.choices.filter((choice) => choice.provider !== "chatgpt-subscription")
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selected && extracted) onSubmit({ provider: "chatgpt-subscription", model: selected.model })
  }
  return (
    <section className="setup">
      <p className="eyebrow">{t("setup.eyebrow")}</p>
      <h1>{t("setup.title")}</h1>
      <p>{t("setup.exclusive.intro")}</p>
      <p>
        <a href={`/sources/${normalization.id}`}>{t("setup.sourcePreview")}</a>
      </p>
      <form onSubmit={submit}>
        <section className="setup-provider-paper" aria-labelledby="provider-paper-title">
          <span id="provider-paper-title" title={t("revision.provider.label")} />
          <label id="provider-label" htmlFor="provider">
            {t("revision.provider.label")}
          </label>
          <select
            id="provider"
            value={selected ? selection : ""}
            onChange={(event) => setSelection(event.target.value)}
          >
            <option value="" disabled>
              {t("setup.chooseModel")}
            </option>
            {choices.map((choice) => (
              <option key={choiceKey(choice)} value={choiceKey(choice)}>
                {choice.label}
              </option>
            ))}
          </select>
          {selected && <ModelAccessNotice access={selected.access} />}
        </section>
        <section className="setup-coverage" aria-labelledby="coverage-heading">
          <h2 id="coverage-heading">{t("setup.review.selected")}</h2>
          {extracted ? (
            <>
              <p>{t("setup.coverage.whole")}</p>
              <ul data-included>
                {normalization.resources.map((resource) =>
                  resource.status === "included" ? (
                    <li key={resource.path}>
                      {t("revision.blocks", { path: resource.path, count: resource.blocks.length })}
                    </li>
                  ) : null,
                )}
              </ul>
            </>
          ) : (
            <p role="status">{t("setup.coverage.empty")}</p>
          )}
          {normalization.resources.some((resource) => resource.status === "excluded") && (
            <>
              <p>{t("setup.coverage.omitted")}</p>
              <ul data-omitted>
                {normalization.resources.map((resource) =>
                  resource.status === "excluded" ? (
                    <li key={resource.path}>
                      {t("setup.resourceUnavailable", {
                        path: resource.path,
                        reason: resource.reason,
                      })}
                    </li>
                  ) : null,
                )}
              </ul>
            </>
          )}
        </section>
        <p>{t("setup.caps")}</p>
        <button type="submit" disabled={busy || !selected || !extracted}>
          {t("setup.review")}
        </button>
      </form>
      <SubscriptionConnections onCatalog={updateCatalog} />
      <details>
        <summary>{t("setup.exclusive.historyTitle")}</summary>
        <p>{t("setup.exclusive.history")}</p>
        <ul>
          {legacy.map((choice) => (
            <li key={choiceKey(choice)}>
              {choice.label} ·{" "}
              <code>
                {choice.provider}/{choice.model}
              </code>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
