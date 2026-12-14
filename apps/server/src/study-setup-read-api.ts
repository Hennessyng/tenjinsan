import type {
  NormalizationRevision,
  PreparationReview,
  StudySetupRevision,
} from "@reading-studio/contracts"
import { SetupRevisionId } from "@reading-studio/contracts"
import type { SourceRepository, Storage } from "@reading-studio/storage"
import { setupChoices, setupReview } from "@reading-studio/studio/study-setup"
import type { Context, Hono } from "hono"
import { localComparison } from "./local-comparison.ts"
import type { AppEnvironment } from "./middleware/access.ts"
import { setupReviewUrl } from "./setup-review-url.ts"
import type { createSetupContext } from "./study-setup-context.ts"
import type { savedSetupDecision } from "./study-setup-send.ts"

type SetupReaders = Pick<
  ReturnType<typeof createSetupContext>,
  "owned" | "available" | "unavailable" | "choices" | "local" | "access"
> & {
  readonly knowledge: Storage["knowledge"] | undefined
  readonly commitments: Storage["fullBookConsent"] | undefined
  readonly savedDecision: (
    setup: StudySetupRevision,
    grantId: string,
    context: Context<AppEnvironment>,
  ) => ReturnType<typeof savedSetupDecision>
  readonly preparation: (
    setup: StudySetupRevision,
    normalization: NormalizationRevision,
  ) => Promise<PreparationReview | undefined | null>
}

export function configureSetupReadApi(
  app: Hono<AppEnvironment>,
  sources: SourceRepository,
  readers: SetupReaders,
): void {
  const { owned, available, access, unavailable, choices, savedDecision, preparation, local } =
    readers
  app.get("/sources/:revision/setup", async (context) => {
    const locale = context.req.query("lang") === "ja" ? "ja" : "en"
    const source = owned(context)
    return source
      ? context.html(
          setupChoices({
            normalization: source.normalization,
            choices: await choices(context.get("ownerId"), context),
            deployment: local(context) ? "local" : "hosted",
            studyQuery: source.studyQuery,
            locale,
          }),
        )
      : context.html(unavailable(context.req.param("revision"), locale), 404)
  })
  app.get("/sources/:revision/setup/:setup", async (context) => {
    const locale = context.req.query("lang") === "ja" ? "ja" : "en"
    const revision = context.req.param("revision")
    const id = SetupRevisionId.safeParse(context.req.param("setup"))
    const setup = id.success ? sources.getSetup(id.data) : null
    const source = owned(
      context,
      setup ? { studyId: setup.studyId, editionId: setup.editionId } : undefined,
    )
    if (
      !source ||
      !setup ||
      setup.studyId !== source.study.id ||
      setup.analysis.normalizationRevisionId !== revision ||
      sources.getLatestSetup(source.study.id)?.id !== setup.id
    )
      return context.html(unavailable(revision, locale), 409)
    if (readers.knowledge?.pending(setup.id))
      return context.html(unavailable(revision, locale), 409)
    const grant = sources.getGrant(`grant-${setup.id}`)
    if (grant?.kind === "active")
      return context.redirect(`/jobs?setup=${encodeURIComponent(setup.id)}`, 303)
    if (grant) return context.html(unavailable(revision, locale), 409)
    const inventory = await preparation(setup, source.normalization)
    if (inventory === null) return context.html(unavailable(revision, locale), 409)
    return context.html(
      setupReview({
        locale,
        setup,
        studyQuery: source.studyQuery,
        normalization: source.normalization,
        available:
          local(context) &&
          (await available(setup.analysis.provider, setup.analysis.model, context.get("ownerId"))),
        preparation: inventory,
        deployment: local(context) ? "local" : "hosted",
        reviewUrl: setupReviewUrl(setup),
      }),
    )
  })
  app.get("/api/study-setup/:revision", async (context) => {
    context.header("Cache-Control", "private, no-store")
    const source = owned(context)
    return source
      ? context.json({
          normalization: source.normalization,
          comparison: localComparison(
            source.normalization,
            readers.commitments?.planning(context.get("ownerId"), source.normalization.editionHash),
          ),
          choices: await choices(context.get("ownerId"), context),
          deployment: local(context) ? "local" : "hosted",
        })
      : context.json({ error: "Setup unavailable" }, 404)
  })
  app.post("/api/study-setup/:revision/:setup/recovery", async (context) => {
    context.header("Cache-Control", "private, no-store")
    if (!local(context) || !context.req.header("origin")) return context.text("Forbidden", 403)
    const body: unknown = await context.req.json().catch(() => null)
    const id = SetupRevisionId.safeParse(context.req.param("setup"))
    const setup = id.success ? sources.getSetup(id.data) : null
    if (
      !setup ||
      setup.analysis.normalizationRevisionId !== context.req.param("revision") ||
      !owned(context, { studyId: setup.studyId, editionId: setup.editionId })
    )
      return context.json({ error: "unavailable" }, 404)
    const result = readers.knowledge?.local(context.get("ownerId"), setup.id, body)
    return result ? context.json(result) : context.json({ error: "recovery-unavailable" }, 409)
  })
  app.get("/api/study-setup/:revision/:setup", async (context) => {
    context.header("Cache-Control", "private, no-store")
    const id = SetupRevisionId.safeParse(context.req.param("setup"))
    const setup = id.success ? sources.getSetup(id.data) : null
    const source = owned(
      context,
      setup ? { studyId: setup.studyId, editionId: setup.editionId } : undefined,
    )
    if (
      !source ||
      !setup ||
      setup.studyId !== source.study.id ||
      setup.analysis.normalizationRevisionId !== source.normalization.id ||
      sources.getLatestSetup(source.study.id)?.id !== setup.id
    )
      return context.json({ error: "Setup unavailable" }, 409)
    const recovery =
      source.normalization.assets?.length && local(context)
        ? readers.knowledge?.status(context.get("ownerId"), setup.id)
        : undefined
    if (recovery === null) return context.json({ error: "recovery-unavailable" }, 409)
    if (recovery && recovery.state !== "open") return context.json({ recovery })
    if (readers.knowledge?.pending(setup.id))
      return context.json(
        { error: local(context) ? "recovery-paused" : "recovery-local-required" },
        409,
      )
    const grant = sources.getGrant(`grant-${setup.id}`)
    if (grant?.kind === "active")
      return context.json({ ...savedDecision(setup, grant.id, context), recovery })
    if (grant) return context.json({ error: "Setup unavailable" }, 409)
    const inventory = await preparation(setup, source.normalization)
    if (inventory === null) return context.json({ error: "inventory-unavailable" }, 409)
    return context.json({
      setup,
      recovery,
      comparison: localComparison(
        source.normalization,
        readers.commitments?.planning(context.get("ownerId"), source.normalization.editionHash),
        setup,
      ),
      reviewUrl: setupReviewUrl(setup),
      normalization: source.normalization,
      attachment: { status: "unavailable", reason: "exact-format-support-unverified" },
      preparation: inventory,
      deployment: local(context) ? "local" : "hosted",
      access: local(context)
        ? await access(setup.analysis.provider, setup.analysis.model, context.get("ownerId"))
        : undefined,
      available:
        local(context) &&
        (await available(setup.analysis.provider, setup.analysis.model, context.get("ownerId"))),
    })
  })
}
