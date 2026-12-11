import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, vi } from "vitest"
import type { ManagedSetupState } from "./managed-setup-fixture.ts"
import { type ManagedWorkflow, managedWorkflowFixture } from "./managed-workflow-fixture.ts"

export const originalSendScenarios = [
  "success",
  "malformed",
  "incomplete",
  "revoked",
  "revoked-inflight",
  "fallback",
  "custom-config",
  "no-stage",
] as const
export type SendScenario =
  | (typeof originalSendScenarios)[number]
  | "bad-request"
  | "cancel-inflight"
  | "model-before-send"
  | "access-before-send"
  | "model-before-worker"
  | "access-before-worker"
const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

export function changeSession(state: ManagedSetupState, kind: "model" | "access") {
  if (!state.metadata.account) throw new TypeError("Missing synthetic identity")
  const changed =
    kind === "model"
      ? { ...state.metadata, models: [] }
      : {
          ...state.metadata,
          account: { ...state.metadata.account, accountId: "different-synthetic-account" },
        }
  state.session.refresh.mockImplementation(async () => {
    state.session.status.mockReturnValue(changed)
    return changed
  })
}
export async function sendFixture(scenario: SendScenario = "success") {
  const flow = await managedWorkflowFixture({
    queueStages: scenario !== "no-stage",
    allowSendRefusal: true,
    beforeSend: async (state) => {
      switch (scenario) {
        case "revoked":
          await state.session.disconnect(state.installationId)
          break
        case "custom-config":
          state.session.profileBlocked.mockReturnValue(true)
          state.session.canDispatch.mockReturnValue(false)
          break
        case "model-before-send":
          changeSession(state, "model")
          break
        case "access-before-send":
          changeSession(state, "access")
          break
        case "success":
        case "malformed":
        case "incomplete":
        case "revoked-inflight":
        case "fallback":
        case "no-stage":
        case "bad-request":
        case "cancel-inflight":
        case "model-before-worker":
        case "access-before-worker":
          break
        default:
          throw new TypeError(`Unknown Send scenario: ${scenario satisfies never}`)
      }
    },
  })
  resources.push(flow)
  return flow
}

export async function waitForHeld(flow: ManagedWorkflow): Promise<void> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    try {
      if ((await readFile(join(flow.control, "held"), "utf8")) === "ready") return
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw new TypeError("Synthetic turn did not reach the held item checkpoint")
}

export function postSendFixture(flow: ManagedWorkflow, path: string, body: unknown) {
  return flow.app.request(`http://127.0.0.1:8787${path}`, {
    method: "POST",
    headers: { origin: "http://127.0.0.1:8787", "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}
