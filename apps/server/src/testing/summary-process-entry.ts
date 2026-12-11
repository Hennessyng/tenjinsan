import { once } from "node:events"
import { createServer } from "node:http"
import { basename, join } from "node:path"
import { getRequestListener } from "@hono/node-server"
import { openStorage } from "@reading-studio/storage"
import { installSummaryProcessProvider } from "@reading-studio/storage/test-support"
import { z } from "zod"
import { createProductionApplication } from "../production-app.ts"
import { loadStudioAssets } from "../studio-assets.ts"

const role = z.literal("api").parse(process.argv[2])
const root = z.string().parse(process.env["SUMMARY_PROCESS_ROOT"])
if (!basename(root).startsWith("ten30-summary-process-"))
  throw new TypeError("Owned synthetic root required")
if (
  process.env["STUDIO_SYNTHETIC_TEST_MODE"] ||
  process.env["STUDIO_PROVIDER_BASE_URL"] ||
  process.env["STUDIO_LIVE_STUDY_TARGET"]
)
  throw new TypeError(
    "Normal process fixture cannot use synthetic worker mode, provider API or live target",
  )
const binary = z.string().parse(process.env["STUDIO_SUBSCRIPTION_CODEX_BINARY"])
const closeProvider = installSummaryProcessProvider(root, binary)
switch (role) {
  case "api": {
    const storage = openStorage({
      databasePath: join(root, "studio.sqlite"),
      privateDataRoot: join(root, "private"),
      runtimeRole: "api",
    })
    const ownerId = storage.libraryOwnerId()
    if (!storage.sources.getInstallation(ownerId))
      storage.sources.createInstallation({ id: "summary-process-installation", ownerId })
    const server = createServer()
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = server.address()
    if (!address || typeof address === "string") throw new TypeError("Missing owned API address")
    const origin = `http://127.0.0.1:${address.port}`
    const app = createProductionApplication({
      storage,
      privateRoot: join(root, "private"),
      assets: loadStudioAssets(z.string().parse(process.env["SUMMARY_STUDIO_DIST"])),
      config: {
        databasePath: join(root, "studio.sqlite"),
        host: "127.0.0.1",
        port: address.port,
        trustedOrigins: [origin],
        trustProxy: false,
      },
    })
    server.on("request", getRequestListener(app.fetch))
    process.send?.({ event: "ready", role, pid: process.pid, origin })
    await new Promise<void>((resolve) => process.once("SIGTERM", resolve))
    const closed = once(server, "close")
    server.close()
    server.closeAllConnections()
    await closed
    await closeProvider()
    storage.close()
    break
  }
  default: {
    const unreachable: never = role
    throw new TypeError(unreachable)
  }
}
process.disconnect?.()
