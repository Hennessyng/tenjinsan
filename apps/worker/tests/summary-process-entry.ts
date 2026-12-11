import { basename } from "node:path"
import { installSummaryProcessProvider } from "@reading-studio/storage/test-support"
import { z } from "zod"
import { runWorkerProcess } from "../src/index.ts"

const role = z.literal("worker").parse(process.argv[2])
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
const closeProvider = installSummaryProcessProvider(
  root,
  z.string().parse(process.env["STUDIO_SUBSCRIPTION_CODEX_BINARY"]),
)
const controller = new AbortController()
process.once("SIGTERM", () => controller.abort())
process.send?.({ event: "ready", role, pid: process.pid })
try {
  await runWorkerProcess({ signal: controller.signal })
} finally {
  await closeProvider()
}
process.disconnect?.()
