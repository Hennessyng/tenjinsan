import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { serve } from "@hono/node-server"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { configuredLiveStudyTarget, openStorage } from "@reading-studio/storage"
import { z } from "zod"
import { parseServerConfig } from "./config.ts"
import { createProductionApplication } from "./production-app.ts"
import { loadStudioAssets } from "./studio-assets.ts"

export function startServerProcess(capacity?: VerifiedRouteCapacity) {
  const config = parseServerConfig(process.env)
  const privateRoot = resolve(z.string().trim().min(1).parse(process.env["PRIVATE_DATA_ROOT"]))
  const storage = openStorage({
    databasePath: config.databasePath,
    privateDataRoot: privateRoot,
    runtimeRole: "api",
    liveStudyTarget: configuredLiveStudyTarget(process.env["STUDIO_LIVE_STUDY_TARGET"]),
  })
  const app = createProductionApplication({
    storage,
    config,
    privateRoot,
    assets: loadStudioAssets(resolve(import.meta.dirname, "../../studio/dist")),
    syntheticMode: process.env["STUDIO_SYNTHETIC_TEST_MODE"] === "enabled",
    ...(capacity ? { capacity } : {}),
  })
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    process.stdout.write(`Reading studio API listening on ${info.address}:${info.port}\n`)
  })
  process.once("SIGTERM", () => {
    server.close(() => storage.close())
  })
  return { app, server, storage }
}

const executablePath = process.argv[1]
if (executablePath !== undefined && import.meta.url === pathToFileURL(executablePath).href)
  startServerProcess()
