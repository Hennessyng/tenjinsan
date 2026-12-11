import {
  assertNever,
  SetupRevisionId,
  StudyId,
  type StudySetupRevision,
  sameSubscriptionDestination,
} from "@reading-studio/contracts"
import { translate } from "@reading-studio/contracts/i18n"
import { ContractBoundaryError, type Storage } from "@reading-studio/storage"
import { revisionPage } from "@reading-studio/studio/revisions"
import { sourcePage } from "@reading-studio/studio/source-viewer"
import type { Context, Hono } from "hono"
import { html } from "hono/html"
import { z } from "zod"
import type { AppEnvironment } from "./middleware/access.ts"
import { setupReviewUrl } from "./setup-review-url.ts"
import { selectedSubscription, subscriptionChoices } from "./subscription-setup.ts"
import { hasForwardedHeaders } from "./subscriptions.ts"

const Expected = z.strictObject({ expectedSetupRevisionId: SetupRevisionId })
const Decision = z.discriminatedUnion("action", [
  Expected.extend({ action: z.literal("fork") }),
  Expected.extend({
    action: z.literal("provider"),
    provider: z.enum(["openrouter", "codex", "anthropic"]),
    model: z.string().optional(),
  }),
  Expected.extend({ action: z.literal("consent") }),
])
type Options = {
  readonly storage: Storage
  readonly localSubscriptions?: boolean
  readonly available?: (provider: "openai" | "anthropic" | "openrouter" | "codex") => boolean
}

export function configureRevisionPage(app: Hono<AppEnvironment>, options: Options) {
  const { storage } = options
  app.use("/revisions/*", async (context, next) => {
    context.header("Cache-Control", "private, no-store")
    context.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    )
    context.header("Referrer-Policy", "same-origin")
    context.header("X-Content-Type-Options", "nosniff")
    await next()
  })
  const handle = async (context: Context<AppEnvironment>) => {
    const locale = context.req.query("lang") === "ja" ? "ja" : "en"
    const json = context.req.path.startsWith("/api/")
    if (json) context.header("Cache-Control", "private, no-store")
    const id = StudyId.safeParse(context.req.param("study"))
    const ownerId = context.get("ownerId")
    const localChoices = subscriptionChoices(
      storage,
      ownerId,
      (options.localSubscriptions ?? false) && !hasForwardedHeaders(context.req.raw.headers),
    )
    const available = (provider: StudySetupRevision["analysis"]["provider"], model: string) =>
      provider === "chatgpt-subscription" &&
      localChoices.some((choice) => choice.model === model) &&
      sameSubscriptionDestination(
        selectedSubscription(storage, ownerId, provider) ?? undefined,
        current().setup.analysis.destination,
      )
    const current = () =>
      storage.revisions.current({ studyId: id.success ? id.data : null, ownerId })
    try {
      current()
    } catch (error) {
      if (!(error instanceof ContractBoundaryError || error instanceof z.ZodError)) throw error
      return json
        ? context.json({ error: "Study unavailable" }, 404)
        : context.html(
            sourcePage(
              translate(locale, "revision.unavailable"),
              html`<h1>${translate(locale, "revision.unavailable")}</h1><a href="/interviews?lang=${locale}">${translate(locale, "revision.back")}</a>`,
              locale,
            ),
            404,
          )
    }
    const render = (error = false) => {
      const view = current()
      const interview = storage.interviews.latest(view.setup.studyId)
      return revisionPage(view, {
        available: available(view.setup.analysis.provider, view.setup.analysis.model),
        error,
        canEdit: interview !== null && interview.analysisRevisionId === view.analysis?.id,
        choices: [],
        reviewUrl: reviewUrl(),
        locale,
      })
    }
    const state = () => {
      const view = current()
      const interview = storage.interviews.latest(view.setup.studyId)
      return {
        view,
        reviewUrl: reviewUrl(),
        available: available(view.setup.analysis.provider, view.setup.analysis.model),
        canEdit: interview !== null && interview.analysisRevisionId === view.analysis?.id,
        choices: [],
      }
    }
    const reviewUrl = () => {
      const setup = current().setup
      return setupReviewUrl(setup)
    }
    const conflict = (status: 409 | 503 = 409) =>
      json
        ? context.json({ error: "This decision is stale or unavailable" }, status)
        : context.html(render(true), status)
    if (context.req.method === "GET") return json ? context.json(state()) : context.html(render())
    const parsed = Decision.safeParse(
      json ? await context.req.json() : await context.req.parseBody({ all: true }),
    )
    if (!parsed.success)
      return json
        ? context.json({ error: "Invalid revision decision" }, 422)
        : context.html(render(true), 422)
    const decision = parsed.data
    const view = current()
    const identity = {
      studyId: view.setup.studyId,
      ownerId,
      expectedSetupRevisionId: decision.expectedSetupRevisionId,
    }
    if (view.setup.id !== decision.expectedSetupRevisionId) return conflict()
    try {
      switch (decision.action) {
        case "fork": {
          const fork = storage.revisions.fork(identity)
          return json
            ? context.json({ forkStudyId: fork.setup.studyId })
            : context.redirect(`/revisions/${fork.setup.studyId}?lang=${locale}`, 303)
        }
        case "provider":
        case "consent":
          return json
            ? context.json(
                {
                  error: "route-re-review-required",
                  reviewUrl: reviewUrl(),
                  transmission: "not-sent",
                },
                409,
              )
            : context.redirect(reviewUrl(), 303)
        default:
          return assertNever(decision)
      }
    } catch (error) {
      if (error instanceof ContractBoundaryError || error instanceof z.ZodError) return conflict()
      throw error
    }
  }
  app.on(["GET", "POST"], "/revisions/:study", handle)
  app.on(["GET", "POST"], "/api/revision-page/:study", handle)
}
