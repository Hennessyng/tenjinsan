import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseEnv } from "node:util"
import { contentDigest, InstallationId } from "@reading-studio/contracts"
import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { z } from "zod"
import { LiveStudyGuard } from "../../../packages/storage/src/live-study-guard.ts"
import * as schema from "../../../packages/storage/src/schema/index.ts"
import { SubscriptionConnections } from "../../../packages/storage/src/subscription-connections.ts"
import { SubscriptionLogin } from "../../../packages/storage/src/subscription-login.ts"
import { SubscriptionSessionStore } from "../../../packages/storage/src/subscription-session-store.ts"
import { parseLocalConfig } from "../../../scripts/local-config.ts"
import { digest } from "./diagram.ts"
import type { Connection, Snapshot } from "./launch.ts"
import type { Trial } from "./picture.ts"

export const inspected = "74c6a6d263f40d65f99c27a815275f5b4ed0bcc2baecc396b4cf3255498bdfc0"
const native =
  "/opt/homebrew/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex"
const blocked = { outcome: "blocked" } as const

function settings() {
  const workspace = resolve(import.meta.dirname, "../../..")
  const env = { ...parseEnv(readFileSync(join(workspace, ".env"), "utf8")), ...process.env }
  const { databasePath, privateDataRoot } = parseLocalConfig(env, workspace)
  const binary = env["STUDIO_SUBSCRIPTION_CODEX_BINARY"] ?? native
  if (
    process.platform !== "darwin" ||
    process.arch !== "arm64" ||
    env["STUDIO_LIVE_STUDY_TARGET"] ||
    env["STUDIO_PROVIDER_BASE_URL"] ||
    env["STUDIO_SYNTHETIC_TEST_MODE"] ||
    databasePath !== join(workspace, "data/studio.sqlite") ||
    privateDataRoot !== join(workspace, "data/private") ||
    ![databasePath, privateDataRoot, binary].every((p) => p === realpathSync(p)) ||
    !lstatSync(databasePath).isFile() ||
    !lstatSync(privateDataRoot).isDirectory() ||
    !lstatSync(binary).isFile() ||
    digest(readFileSync(binary)) !== inspected
  )
    return null
  return { databasePath, privateDataRoot, binary }
}

export function marker(root: string, trial: Trial) {
  return join(root, trial === "graph" ? ".ten35-consumed" : ".ten35-consumed-sentence")
}

export async function managed<T>(
  readonly: boolean,
  operation: (storage: Connection, root: string) => Promise<T>,
  trial: Trial = "graph",
) {
  const local = settings()
  if (!local) return { outcome: "settings-unavailable" } as const
  const { databasePath, privateDataRoot, binary } = local
  if (lstatSync(marker(privateDataRoot, trial), { throwIfNoEntry: false }))
    return { outcome: "already-used" } as const
  if (trial === "sentence" && !lstatSync(marker(privateDataRoot, "graph")).isDirectory())
    return blocked
  const sqlite = new Database(databasePath, { readonly, fileMustExist: true })
  try {
    if (readonly) sqlite.pragma("query_only = ON")
    sqlite.pragma("foreign_keys = ON")
    const rows = sqlite.prepare("SELECT id FROM installations LIMIT 2").all()
    const [{ id: installation }] = z.tuple([z.object({ id: InstallationId })]).parse(rows)
    const context = {
      sqlite,
      db: drizzle({ client: sqlite, schema }),
      liveStudyGuard: new LiveStudyGuard({ sqlite }),
    }
    const subscriptionConnections = new SubscriptionConnections(context)
    const store = new SubscriptionSessionStore(context, subscriptionConnections)
    const state = store.status(installation)
    if (state.status !== "connected" || !state.generation) return blocked
    const home = join(
      privateDataRoot,
      "subscription-connections",
      contentDigest(installation),
      state.generation,
    )
    if (realpathSync(home) !== home || !lstatSync(home).isDirectory()) return blocked
    if (!readonly) process.env["STUDIO_SUBSCRIPTION_CODEX_BINARY"] = binary
    const subscriptionLogin = new SubscriptionLogin(store, privateDataRoot)
    try {
      return await operation(
        { subscriptionLogin, subscriptionConnections, installation },
        privateDataRoot,
      )
    } finally {
      subscriptionLogin.close()
    }
  } finally {
    sqlite.close()
  }
}

export function inspect(
  model: string,
  select: (storage: Connection, model: string, trial: Trial) => Snapshot | null,
  trial: Trial = "graph",
) {
  return managed(
    true,
    async (storage) => {
      const snapshot = select(storage, model, trial)
      return snapshot ? { outcome: "ready", snapshot } : blocked
    },
    trial,
  )
}
