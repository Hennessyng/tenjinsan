import { appendFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { LocalSubscriptionSession } from "@reading-studio/contracts"
import { type LocalToolSession, SubscriptionLogin } from "../src/subscription-login.ts"
import { SubscriptionToolRpc } from "../src/subscription-tool-rpc.ts"
import { registerSyntheticSubscriptionTool } from "../src/synthetic-transport.ts"

export function installSummaryProcessProvider(root: string, binary: string) {
  registerSyntheticSubscriptionTool(binary)
  const active = new Set<SubscriptionToolRpc>()
  const activity = (method: string) =>
    appendFileSync(
      join(root, "activity.jsonl"),
      `${JSON.stringify({ method, pid: process.pid })}\n`,
    )
  const metadata = () => {
    const connected = readFileSync(join(root, "connection"), "utf8") === "connected"
    return LocalSubscriptionSession.parse({
      status: connected ? "connected" : "disconnected",
      generation: connected ? "00000000-0000-4000-8000-000000000001" : null,
      connectionRevision: 0,
      billingRoute: "subscription-provider-managed",
      authUrl: null,
      expiresAt: null,
      catalog: connected ? "checked" : "not-checked",
      account: connected
        ? {
            email: "summary-process@example.test",
            accountId: "summary-process-account",
            planType: "synthetic",
            workspaceId: "summary-process-workspace",
          }
        : null,
      models: connected ? [{ model: "study-model", label: "Synthetic managed summary model" }] : [],
    })
  }
  SubscriptionLogin.prototype.status = () => {
    activity("status")
    return metadata()
  }
  SubscriptionLogin.prototype.canDispatch = () => {
    activity("can-dispatch")
    return metadata().status === "connected"
  }
  SubscriptionLogin.prototype.profileBlocked = () => {
    activity("profile-check")
    return false
  }
  SubscriptionLogin.prototype.refresh = async () => {
    activity("refresh")
    return metadata()
  }
  SubscriptionLogin.prototype.connect = async () => {
    activity("forbidden-connect")
    throw new TypeError("Real login forbidden in process fixture")
  }
  SubscriptionLogin.prototype.withSession = async <T>(
    _installation: string,
    operation: (session: LocalToolSession) => Promise<T>,
    syntheticOnly = false,
  ): Promise<T> => {
    activity("dispatch-session")
    if (syntheticOnly)
      throw new TypeError("Ordinary summary must not inherit strict synthetic-only authorization")
    const state = metadata()
    if (state.status !== "connected") throw new TypeError("Disconnected fixture cannot dispatch")
    const rpc = new SubscriptionToolRpc(join(root, "empty-profile"), "chatgpt-subscription", true)
    active.add(rpc)
    try {
      await rpc.initialize()
      return await operation({ rpc, state })
    } finally {
      rpc.stop()
      await rpc.closed
      active.delete(rpc)
    }
  }
  globalThis.fetch = () => {
    activity("forbidden-network")
    throw new TypeError("Process fixture external fetch forbidden")
  }
  return async () => {
    for (const rpc of active) rpc.stop()
    await Promise.all([...active].map((rpc) => rpc.closed))
  }
}
