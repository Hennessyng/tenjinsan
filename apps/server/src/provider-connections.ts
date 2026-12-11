import type { Storage } from "@reading-studio/storage"
import type { Hono } from "hono"
import type { AppEnvironment } from "./middleware/access.ts"
import { subscriptionChoices } from "./subscription-setup.ts"
import { hasForwardedHeaders } from "./subscriptions.ts"

export async function offeredModels(storage: Storage | undefined, ownerId: string, local = false) {
  return subscriptionChoices(storage, ownerId, local)
}

export function configureProviderConnections(app: Hono<AppEnvironment>, _storage: Storage) {
  app.get("/api/provider-connections/codex", (context) => {
    context.header("Cache-Control", "private, no-store")
    return context.json({
      available: false,
      status: "read-only",
      reason: "route-re-review-required",
      f4: "BLOCKED",
    })
  })
  app.post("/api/provider-connections/codex/:action", (context) => {
    context.header("Cache-Control", "private, no-store")
    if (!context.req.header("origin")) return context.json({ error: "Forbidden" }, 403)
    if (hasForwardedHeaders(context.req.raw.headers))
      return context.json({ error: "local-only", transmission: "not-sent" }, 403)
    return context.json({ error: "route-re-review-required", transmission: "not-sent" }, 409)
  })
}
