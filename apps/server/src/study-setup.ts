import { randomUUID } from "node:crypto"
import {
  ANALYSIS_EVALUATION_PURPOSE,
  BATCHED_VERIFICATION_VERSION,
  isSubscriptionProvider,
  StudySetupRevision,
} from "@reading-studio/contracts"
import { proposeNormalBatchedDraft } from "@reading-studio/generation"
import { defaultSettings, LOCAL_CHATGPT_INFERENCE_POLICY } from "@reading-studio/providers"
import type { Context, Hono } from "hono"
import type { AppEnvironment } from "./middleware/access.ts"
import { preparationReview } from "./study-preparation.ts"
import { subscriptionSendRefusal } from "./study-send-guards.ts"
import { createSetupContext } from "./study-setup-context.ts"
import { configureSetupDecision, type SetupDecisionOptions } from "./study-setup-decision.ts"
import { Draft, selectSourceScope } from "./study-setup-input.ts"
import { configureSetupReadApi } from "./study-setup-read-api.ts"
import { savedSetupDecision } from "./study-setup-send.ts"
import { selectedSubscription } from "./subscription-setup.ts"
import { hasForwardedHeaders } from "./subscriptions.ts"

export function configureStudySetup(app: Hono<AppEnvironment>, options: SetupDecisionOptions) {
  const { sources } = options
  app.use("/sources/:revision/setup/*", async (context, next) => {
    context.header("Referrer-Policy", "same-origin")
    await next()
  })
  app.use("/sources/:revision/setup", async (context, next) => {
    context.header("Referrer-Policy", "same-origin")
    await next()
  })
  const helpers = createSetupContext(options)
  const { choices, owned, unavailable } = helpers
  configureSetupDecision(app, options, helpers)
  configureSetupReadApi(app, sources, {
    ...helpers,
    knowledge: options.storage?.knowledge,
    blobs: options.storage?.blobs,
    commitments: options.storage?.fullBookConsent,
    savedDecision: (setup, grantId, context) => {
      const saved = savedSetupDecision(options.storage, setup, grantId)
      const refusal = saved.reviewRequired ? null : subscriptionSendRefusal(context, options, setup)
      return refusal ? { ...saved, schedulingFailure: refusal, canResume: false } : saved
    },
    preparation: (setup, normalization) => preparationReview(options, setup, normalization),
  })
  async function createDraft(context: Context<AppEnvironment>) {
    const locale = context.req.query("lang") === "ja" ? "ja" : "en"
    const json = context.req.path.startsWith("/api/")
    if (!context.req.header("origin")) return context.text("Forbidden", 403)
    const revision = context.req.param("revision") ?? ""
    const source = owned(context)
    const recoveryBlocked = () =>
      revision.startsWith("recovery-pending-") ||
      (source &&
        options.storage &&
        source.normalization.assets?.length &&
        !options.storage.fullBookConsent.isCurrentSource(source.normalization.editionId, revision))
    if (recoveryBlocked()) return context.json({ error: "source-review-required" }, 409)
    if (!source)
      return json
        ? context.json({ error: "Setup unavailable" }, 404)
        : context.html(unavailable(revision, locale), 404)
    const parsed = Draft.safeParse(
      json ? await context.req.json() : await context.req.parseBody({ all: true }),
    )
    if (!parsed.success)
      return json
        ? context.json({ error: "Invalid setup choices" }, 400)
        : context.text("Invalid setup choices", 400)
    const latest = sources.getLatestSetup(source.study.id)
    if (latest?.analysis.purpose || (parsed.data.purpose && latest))
      return context.json(
        { error: "analysis-purpose-requires-fresh-study", transmission: "not-sent" },
        409,
      )
    const { provider } = parsed.data
    if (
      isSubscriptionProvider(provider) &&
      (!options.localSubscriptions ||
        hasForwardedHeaders(context.req.raw.headers) ||
        !selectedSubscription(options.storage, context.get("ownerId"), provider))
    )
      return context.json({ error: "subscription-unverified", transmission: "not-sent" }, 409)
    const destination = selectedSubscription(options.storage, context.get("ownerId"), provider)
    const selection = selectSourceScope(source.normalization)
    switch (selection.kind) {
      case "error":
        return json
          ? context.json({ error: selection.message }, 422)
          : context.text(selection.message, 422)
      case "ready":
        break
      default:
        return assertNever(selection)
    }
    const choice = (await choices(context.get("ownerId"), context)).find(
      (choice) =>
        choice.provider === provider &&
        parsed.data.model !== undefined &&
        choice.model === parsed.data.model,
    )
    if (!choice)
      return json
        ? context.json({ error: "Unsupported model" }, 400)
        : context.text("Unsupported model", 400)
    let setup = StudySetupRevision.parse({
      id: randomUUID(),
      studyId: source.study.id,
      editionId: source.normalization.editionId,
      analysis: {
        editionHash: source.normalization.editionHash,
        normalizationRevisionId: source.normalization.id,
        scope: selection.scope,
        provider,
        model: choice.model,
        ...(parsed.data.purpose ? { purpose: ANALYSIS_EVALUATION_PURPOSE } : {}),
        ...(destination ? { destination } : {}),
        analysisPromptVersion: "whole-book-2",
        analysisSchemaVersion: "whole-book-2",
        processing: {
          inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY,
          preprocessingVersion: "batched-room-5",
          ...(!parsed.data.purpose &&
          options.bookMapCapacity?.evidenceScope?.kind === "synthetic-offline" &&
          options.bookMapCapacity.grouping === "adjacent-headings-1" &&
          source.normalization.coverage === "complete"
            ? { grouping: options.bookMapCapacity.grouping }
            : {}),
          synthesisVersion: BATCHED_VERIFICATION_VERSION,
          capacityId: options.bookMapCapacity?.id ?? "unverified",
        },
        settings: defaultSettings,
      },
      generation: {
        promptVersion: "generation-1",
        schemaVersion: "generation-1",
        settings: defaultSettings,
      },
    })
    const preparation = await proposeNormalBatchedDraft({
      setup,
      normalization: source.normalization,
      ...(options.bookMapCapacity ? { capacity: options.bookMapCapacity } : {}),
      cap: parsed.data.purpose
        ? (options.storage?.liveStudyBudget.analysisAllowance(
            source.study.ownerId,
            source.normalization.editionHash,
          ) ?? 0)
        : 64,
      used: 0,
    })
    if (preparation.kind === "ready") setup = preparation.setup
    if (recoveryBlocked()) return context.json({ error: "source-review-required" }, 409)
    sources.appendSetup({
      record: setup,
      parentRevisionId: sources.getLatestSetup(source.study.id)?.id ?? null,
    })
    return json
      ? context.json({ setupId: setup.id }, 201)
      : context.redirect(
          `/sources/${revision}/setup/${setup.id}?lang=${locale}${source.studyQuery ? `&${source.studyQuery}` : ""}`,
          303,
        )
  }
  app.post("/sources/:revision/setup", createDraft)
  app.post("/api/study-setup/:revision", createDraft)
}
function assertNever(value: never): never {
  throw new TypeError(`Unknown setup decision: ${value}`)
}
