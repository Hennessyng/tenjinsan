import { APP_SUMMARY_POLICY, type StudySetupRevision } from "@reading-studio/contracts"
import {
  createSummaryDraft,
  queueSummary,
  SummaryPreparationError,
  savedSummary,
  summaryIndex,
  summaryReview,
} from "@reading-studio/generation/app-summary"
import { ProviderError } from "@reading-studio/providers"
import { requireSummaryConnection } from "@reading-studio/providers/app-summary"
import type { Storage } from "@reading-studio/storage"
import type { Hono } from "hono"
import { z } from "zod"
import type { AppEnvironment } from "./middleware/access.ts"
import { selectedSubscription } from "./subscription-setup.ts"
import { hasForwardedHeaders } from "./subscriptions.ts"

const Draft = z.strictObject({ studyId: z.string().min(1), model: z.string().min(1) })
const Send = z.strictObject({
  reviewBinding: z.string(),
  acknowledgeLimits: z.boolean(),
  acknowledgeOmissions: z.boolean(),
})

export function configureAppSummaries(app: Hono<AppEnvironment>, storage: Storage, local: boolean) {
  const owns = (ownerId: string, setup: StudySetupRevision) =>
    storage.sources
      .listStudiesByEdition(setup.editionId)
      .some((study) => study.id === setup.studyId && study.ownerId === ownerId)
  app.get("/api/summaries/:revision", (context) => {
    context.header("Cache-Control", "private, no-store")
    try {
      return context.json(
        summaryIndex(storage, context.req.param("revision"), context.get("ownerId")),
      )
    } catch (error) {
      if (error instanceof ProviderError) return context.json({ error: "summary-unavailable" }, 404)
      throw error
    }
  })
  app.post("/api/summaries/:revision", async (context) => {
    const parsed = Draft.safeParse(await context.req.json())
    const ownerId = context.get("ownerId")
    const normalization = storage.sources.getNormalization(context.req.param("revision"))
    if (!parsed.success) return context.json({ error: "invalid-summary-choices" }, 400)
    if (
      !normalization ||
      !storage.sources
        .listStudiesByEdition(normalization.editionId)
        .some((study) => study.id === parsed.data.studyId && study.ownerId === ownerId)
    )
      return context.json({ error: "summary-unavailable" }, 404)
    if (storage.sources.getLatestSetup(parsed.data.studyId)?.analysis.purpose)
      return context.json(
        { error: "analysis-purpose-requires-fresh-study", transmission: "not-sent" },
        409,
      )
    if (!local || hasForwardedHeaders(context.req.raw.headers))
      return context.json({ error: "subscription-unverified" }, 409)
    const destination = selectedSubscription(storage, ownerId, "chatgpt-subscription")
    if (!destination) return context.json({ error: "subscription-unverified" }, 409)
    if (
      !storage.subscriptionLogin
        .status(destination.installationId)
        .models.some((model) => model.model === parsed.data.model)
    )
      return context.json({ error: "unsupported-model", transmission: "not-sent" }, 409)
    try {
      const review = createSummaryDraft(storage, {
        ...parsed.data,
        normalizationId: normalization.id,
        destination,
      })
      requireSummaryConnection(
        { storage, ownerId, installationId: destination.installationId, localSubscriptions: local },
        review.setup,
      )
      return context.json(review, 201)
    } catch (error) {
      if (error instanceof SummaryPreparationError)
        return context.json(
          {
            error: error.code,
            transmission: "not-sent",
            policy: APP_SUMMARY_POLICY,
            requestBytes: error.requestBytes ?? null,
            nextStep: error.nextStep,
          },
          422,
        )
      if (error instanceof ProviderError)
        return context.json(
          {
            error: error.code,
            transmission: "not-sent",
            policy: APP_SUMMARY_POLICY,
          },
          409,
        )
      throw error
    }
  })
  const ownedSetup = (ownerId: string, revision: string, id: string) => {
    const setup = storage.sources.getSetup(id)
    return setup &&
      setup.analysis.analysisPromptVersion === APP_SUMMARY_POLICY.version &&
      setup.analysis.analysisSchemaVersion === APP_SUMMARY_POLICY.version &&
      setup.analysis.normalizationRevisionId === revision &&
      owns(ownerId, setup)
      ? setup
      : null
  }
  app.get("/api/summaries/:revision/:setup", (context) => {
    context.header("Cache-Control", "private, no-store")
    const setup = ownedSetup(
      context.get("ownerId"),
      context.req.param("revision"),
      context.req.param("setup"),
    )
    if (!setup) return context.json({ error: "summary-unavailable" }, 404)
    return context.json(savedSummary(storage, setup))
  })
  app.post("/api/summaries/:revision/:setup", async (context) => {
    const ownerId = context.get("ownerId")
    const setup = ownedSetup(ownerId, context.req.param("revision"), context.req.param("setup"))
    if (!setup) return context.json({ error: "summary-unavailable" }, 404)
    const parsed = Send.safeParse(await context.req.json())
    if (!parsed.success) return context.json({ error: "invalid-summary-consent" }, 400)
    const existing = storage.execution.getJob(`summary-${setup.id}`)
    if (existing) return context.json(savedSummary(storage, setup), 200)
    try {
      const review = summaryReview(storage, setup)
      if (
        storage.sources.getLatestSetup(setup.studyId)?.id !== setup.id ||
        parsed.data.reviewBinding !== review.reviewBinding ||
        !parsed.data.acknowledgeLimits ||
        (review.normalization?.coverage === "partial" && !parsed.data.acknowledgeOmissions)
      )
        return context.json(
          { error: "summary-fresh-review-required", transmission: "not-sent" },
          409,
        )
      const installationId = storage.sources.getInstallation(ownerId)
      if (!installationId) throw new ProviderError("unauthorized")
      requireSummaryConnection(
        {
          storage,
          ownerId,
          installationId,
          localSubscriptions: local && !hasForwardedHeaders(context.req.raw.headers),
        },
        setup,
      )
      queueSummary(storage, setup, ownerId)
      return context.json(savedSummary(storage, setup), 202)
    } catch (error) {
      if (error instanceof SummaryPreparationError)
        return context.json(
          { error: error.code, transmission: "not-sent", nextStep: error.nextStep },
          422,
        )
      if (error instanceof ProviderError)
        return context.json({ error: error.code, transmission: "not-sent" }, 409)
      throw error
    }
  })
}
