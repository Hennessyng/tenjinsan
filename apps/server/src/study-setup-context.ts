import {
  EditionId,
  NormalizationRevisionId,
  StudyId,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { translate, type UiLocale } from "@reading-studio/contracts/i18n"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import type { SourceRepository, Storage } from "@reading-studio/storage"
import { setupResult } from "@reading-studio/studio/study-setup"
import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"
import type { AppEnvironment } from "./middleware/access.ts"
import { offeredModels } from "./provider-connections.ts"
import { hasForwardedHeaders } from "./subscriptions.ts"

export type SetupContextOptions = {
  readonly sources: SourceRepository
  readonly storage?: Storage
  readonly localSubscriptions?: boolean
  readonly bookMapCapacity?: VerifiedRouteCapacity
  readonly available?: (provider: "openai" | "anthropic" | "openrouter" | "codex") => boolean
}
export function createSetupContext(options: SetupContextOptions) {
  const local = (context?: Context<AppEnvironment>) =>
    (options.localSubscriptions ?? false) &&
    (!context || !hasForwardedHeaders(context.req.raw.headers))
  const choices = async (ownerId: string, context?: Context<AppEnvironment>) =>
    offeredModels(options.storage, ownerId, local(context))
  const available = async (
    provider: StudySetupRevision["analysis"]["provider"],
    model: string,
    ownerId: string,
  ) =>
    provider === "chatgpt-subscription" &&
    (await choices(ownerId)).some(
      (choice) => choice.provider === provider && choice.model === model,
    )
  const access = async (
    provider: StudySetupRevision["analysis"]["provider"],
    model: string,
    ownerId: string,
  ) =>
    (await choices(ownerId)).find(
      (choice) => choice.provider === provider && choice.model === model,
    )?.access
  const owned = (
    context: Context<AppEnvironment>,
    stored?: { readonly studyId: string; readonly editionId: string },
  ) => {
    const revision = context.req.param("revision") ?? ""
    const ownerId = context.get("ownerId")
    const parsed = NormalizationRevisionId.safeParse(revision)
    if (!parsed.success) return null
    const normalization = options.sources.getNormalization(parsed.data)
    if (!normalization) return null
    const ids = context.req.queries("studyId")
    const editions = context.req.queries("editionId")
    let selected = stored
    if (ids !== undefined || editions !== undefined) {
      const query = z
        .object({ studyId: z.tuple([StudyId]), editionId: z.tuple([EditionId]) })
        .safeParse({ studyId: ids, editionId: editions })
      if (!query.success) return null
      const explicit = { studyId: query.data.studyId[0], editionId: query.data.editionId[0] }
      if (
        stored &&
        (stored.studyId !== explicit.studyId || stored.editionId !== explicit.editionId)
      )
        return null
      selected = explicit
    }
    const cookie = getCookie(context, "tj_study")
    if (cookie !== undefined && !StudyId.safeParse(cookie).success) return null
    if (
      selected &&
      (selected.editionId !== normalization.editionId ||
        (cookie !== undefined && cookie !== selected.studyId))
    )
      return null
    const selectedId = selected?.studyId ?? cookie
    const study = options.sources
      .listStudiesByEdition(normalization.editionId)
      .find(
        (study) =>
          study.ownerId === ownerId && (selectedId === undefined || study.id === selectedId),
      )
    return study
      ? {
          normalization,
          study,
          studyQuery:
            selectedId === undefined
              ? ""
              : new URLSearchParams({
                  studyId: study.id,
                  editionId: normalization.editionId,
                }).toString(),
        }
      : null
  }
  const unavailable = (revision: string, locale: UiLocale = "en") =>
    setupResult({
      title: translate(locale, "setup.unavailable"),
      message: translate(locale, "setup.stale"),
      revision,
      locale,
    })
  return { choices, available, access, owned, unavailable, local }
}
