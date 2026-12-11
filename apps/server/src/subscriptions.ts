import { randomUUID } from "node:crypto"
import { SubscriptionProvider, SubscriptionSnapshot } from "@reading-studio/contracts"
import { type Storage, SubscriptionLoginError } from "@reading-studio/storage"
import type { Hono } from "hono"
import { z } from "zod"
import type { AppEnvironment, SecurityConfig } from "./middleware/access.ts"
import { chatGPTModels } from "./subscription-model-access.ts"

const loopback = new Set(["127.0.0.1", "::1", "[::1]", "localhost"])
export function hasForwardedHeaders(headers: Headers): boolean {
  return ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"].some((header) =>
    headers.has(header),
  )
}
export function localSubscriptionAccess(
  host: string | undefined,
  security: Pick<SecurityConfig, "trustedOrigins" | "trustProxy">,
): boolean {
  return (
    host !== undefined &&
    loopback.has(host) &&
    !security.trustProxy &&
    security.trustedOrigins.length > 0 &&
    security.trustedOrigins.every((origin) => loopback.has(new URL(origin).hostname))
  )
}
const routes = {
  "chatgpt-subscription": "codex-app-server",
  "claude-subscription": "claude-code-unmodified",
  "grok-subscription": "grok-build",
} as const

export function configureSubscriptions(
  app: Hono<AppEnvironment>,
  options: {
    readonly storage: Storage
    readonly local: boolean
  },
) {
  const { storage, local } = options
  function installation(ownerId: string): string {
    return (
      storage.sources.getInstallation(ownerId) ??
      storage.sources.createInstallation({ id: randomUUID(), ownerId })
    )
  }
  function snapshot(ownerId: string): SubscriptionSnapshot {
    const installationId = storage.sources.getInstallation(ownerId)
    return SubscriptionSnapshot.parse({
      deployment: local ? "local" : "hosted",
      connections: SubscriptionProvider.options.map((provider) => {
        const revision = installationId
          ? storage.subscriptionConnections.revision(installationId, provider)
          : 0
        const current = local && provider === "chatgpt-subscription"
        const session =
          current && installationId ? storage.subscriptionLogin.status(installationId) : null
        const dispatchReady =
          local &&
          installationId !== null &&
          current &&
          storage.subscriptionLogin.canDispatch(installationId)
        const profileBlocked =
          local &&
          installationId !== null &&
          current &&
          storage.subscriptionLogin.profileBlocked(installationId)
        return {
          provider,
          route: routes[provider],
          status: !local
            ? "local-only"
            : provider !== "chatgpt-subscription"
              ? "legacy-read-only"
              : (session?.status ?? "disconnected"),
          connectionRevision: revision,
          canConnect:
            local &&
            !profileBlocked &&
            provider === "chatgpt-subscription" &&
            session?.status !== "pending" &&
            session?.status !== "connected",
          canDispatch: dispatchReady,
          billingRoute:
            provider === "chatgpt-subscription" ? "subscription-provider-managed" : null,
          authUrl: session?.authUrl ?? null,
          catalog: session?.catalog ?? "not-checked",
          models:
            session && installationId
              ? chatGPTModels(storage, { ownerId, installationId }, session)
              : [],
          account: session?.account ?? null,
          blockers:
            provider !== "chatgpt-subscription"
              ? ["route-policy"]
              : profileBlocked
                ? ["custom-configuration"]
                : [],
        }
      }),
    })
  }
  app.use("/api/subscription-connections*", async (context, next) => {
    context.header("Cache-Control", "private, no-store")
    if (local && hasForwardedHeaders(context.req.raw.headers))
      return context.json({ error: "local-only", transmission: "not-sent" }, 403)
    return next()
  })
  app.get("/api/subscription-connections", (context) =>
    context.json(snapshot(context.get("ownerId"))),
  )
  app.post("/api/subscription-connections/:provider/:action", async (context) => {
    if (!local) return context.json({ error: "local-only", transmission: "not-sent" }, 403)
    if (!context.req.header("origin")) return context.json({ error: "Forbidden" }, 403)
    const provider = SubscriptionProvider.safeParse(context.req.param("provider"))
    if (!provider.success) return context.json({ error: "Unknown subscription provider" }, 404)
    if (provider.data !== "chatgpt-subscription")
      return context.json({ error: "route-re-review-required", transmission: "not-sent" }, 409)
    let body: unknown
    try {
      body = await context.req.json()
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      return context.json({ error: "invalid-connection-request", transmission: "not-sent" }, 400)
    }
    if (!z.strictObject({}).safeParse(body).success)
      return context.json({ error: "invalid-connection-request", transmission: "not-sent" }, 400)
    try {
      const id = installation(context.get("ownerId"))
      const login = storage.subscriptionLogin
      switch (context.req.param("action")) {
        case "connect":
        case "reconnect":
          await login.connect(id)
          break
        case "refresh":
          await login.refresh(id)
          break
        case "disconnect":
          await login.disconnect(id)
          break
        default:
          return context.json({ error: "Unknown action" }, 404)
      }
      return context.json(snapshot(context.get("ownerId")))
    } catch (error) {
      if (!(error instanceof SubscriptionLoginError)) throw error
      return context.json(
        { error: error.code, transmission: "not-sent" },
        error.code === "connection-busy" ? 409 : 503,
      )
    }
  })
}
