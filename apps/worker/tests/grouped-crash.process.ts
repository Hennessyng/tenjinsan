import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { join } from "node:path"
import { LocalSubscriptionSession, subscriptionDestination } from "@reading-studio/contracts"
import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { type LocalToolSession, openStorage } from "@reading-studio/storage"
import {
  registerSyntheticSubscriptionTool,
  SubscriptionToolRpc,
} from "@reading-studio/storage/test-support"
import {
  advanceProductionStage,
  recoverGroupedChecks,
  recoverQuestionHandoffs,
} from "../src/production-handoffs.ts"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"

if (!process.send || !process.cwd().split("/").at(-1)?.startsWith("ten26-managed-flow-"))
  throw new Error("Fixture only")
globalThis.fetch = async () => {
  throw new Error("Offline only")
}
const metadata = LocalSubscriptionSession.parse(JSON.parse(process.argv[2] ?? "null"))
const destination = subscriptionDestination(
  "chatgpt-subscription",
  "managed-installation",
  metadata,
)
if (!destination || metadata.account?.accountId !== "synthetic")
  throw new Error("Synthetic session required")
const capacity: VerifiedRouteCapacity = {
  destination,
  provider: "chatgpt-subscription",
  model: "study-model",
  grouping: "adjacent-headings-1",
  id: "synthetic-managed-workflow-v1",
  contextTokens: 100000,
  maxOutputTokens: 6000,
  maxRequestBytes: 32000,
  evidence: "Test-only byte-token grammar; not real ChatGPT capacity evidence",
  evidenceScope: {
    kind: "synthetic-offline",
    measurement: "legacy-tool-input-pad-1",
    downstream: "unverified",
  },
  countInputTokens: (r) => Buffer.byteLength(JSON.stringify([r.prompt, r.schema])),
}
registerSyntheticSubscriptionTool(join(process.cwd(), "fake-app-server"))
const storage = openStorage({
  databasePath: join(process.cwd(), "studio.sqlite"),
  privateDataRoot: join(process.cwd(), "private"),
  runtimeRole: "worker",
})
Object.assign(storage.subscriptionLogin, {
  status: () => metadata,
  canDispatch: () => true,
  profileBlocked: () => false,
  refresh: async () => metadata,
  connect: async () => {
    throw new Error("No login")
  },
  async withSession<T>(
    _installation: string,
    operation: (session: LocalToolSession) => Promise<T>,
  ) {
    const rpc = new SubscriptionToolRpc(process.cwd(), "chatgpt-subscription", true)
    try {
      await rpc.initialize()
      return await operation({ rpc, state: metadata })
    } finally {
      rpc.stop()
      await rpc.closed
    }
  },
})
const access = { localSubscriptions: true, capacity }
const worker = new WorkerRuntime({
  storage,
  clock: () => new Date(),
  tokenFactory: randomUUID,
  attemptIdFactory: () => randomUUID(),
  leaseDurationMs: 120000,
  resolveStage: (job) =>
    resolveProductionStage(
      {
        ...access,
        storage,
        ownerId: job.grant.ownerId,
        installationId: job.grant.installationId,
        clock: () => new Date(),
      },
      job,
    ),
})
try {
  recoverQuestionHandoffs(storage, true, capacity)
  process.send("ready")
  while (true) {
    const [command] = await once(process, "message")
    if (command === "close") break
    const result = await worker.runNext()
    if (result.kind === "provider") {
      if (command !== "hold") advanceProductionStage(storage, result.job, access)
      process.send(result.job.state)
    } else {
      const admission = storage.maintenance.enter()
      if (!admission) throw new Error("Admission blocked")
      try {
        if (result.kind === "idle") recoverGroupedChecks(storage, access)
      } finally {
        storage.maintenance.leave(admission)
      }
      process.send(result.kind)
    }
  }
} finally {
  storage.close()
  process.disconnect?.()
}
