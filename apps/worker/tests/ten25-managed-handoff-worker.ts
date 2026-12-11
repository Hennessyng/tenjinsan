import { SubscriptionDestination, sameSubscriptionDestination } from "@reading-studio/contracts"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { openStorage } from "@reading-studio/storage"
import { registerSyntheticSubscriptionTool } from "@reading-studio/storage/test-support"
import { z } from "zod"
import { runProductionWorker } from "../src/production-runtime.ts"

globalThis.fetch = async () => {
  throw new TypeError("Synthetic handoff worker cannot use HTTP")
}
const config = z
  .object({
    DATABASE_PATH: z.string(),
    PRIVATE_DATA_ROOT: z.string(),
    TEN25_SETUP_ID: z.string(),
    TEN25_TEST_CAPACITY: z.string(),
  })
  .parse(process.env)
const storage = openStorage({
  databasePath: config.DATABASE_PATH,
  privateDataRoot: config.PRIVATE_DATA_ROOT,
})
const setup = storage.sources.getSetup(config.TEN25_SETUP_ID)
storage.close()
if (!setup?.analysis.destination) throw new TypeError("Missing synthetic handoff destination")
const destination = setup.analysis.destination
const certificate = z
  .object({
    id: z.literal("ten25-synthetic-byte-grammar-v1"),
    provider: z.literal("chatgpt-subscription"),
    model: z.literal("study-model"),
    destination: SubscriptionDestination,
    contextTokens: z.literal(100000),
    maxOutputTokens: z.literal(6000),
    maxRequestBytes: z.literal(32000),
    evidence: z.string(),
  })
  .parse(JSON.parse(config.TEN25_TEST_CAPACITY))
if (!sameSubscriptionDestination(certificate.destination, destination))
  throw new TypeError("Synthetic capacity destination changed")
const capacity: VerifiedRouteCapacity = {
  ...certificate,
  evidenceScope: {
    kind: "synthetic-offline",
    measurement: "legacy-tool-input-pad-1",
    downstream: "unverified",
  },
  countInputTokens: (request) =>
    Buffer.byteLength(JSON.stringify([request.prompt, request.schema]), "utf8"),
}
const binary = process.env["STUDIO_SUBSCRIPTION_CODEX_BINARY"]
if (!binary) throw new TypeError("Missing owned synthetic worker executable")
registerSyntheticSubscriptionTool(binary)
const signal = new AbortController()
process.once("SIGTERM", () => signal.abort())
process.once("SIGINT", () => signal.abort())
await runProductionWorker(signal.signal, capacity)
