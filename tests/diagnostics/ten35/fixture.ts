import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, vi } from "vitest"
import {
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "../../../apps/worker/tests/managed-workflow-fixture.ts"
import { readiness } from "./launch.ts"
import { observeOnce } from "./once.ts"

const flows: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of flows.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

export async function fixture(reply: object | string) {
  const flow = await managedWorkflowFixture({ serverCapacity: false })
  flows.push(flow)
  await flow.respond(reply)
  const selected = readiness(connection(flow), "study-model")
  if (!selected) throw new TypeError("Missing fixture model")
  return {
    flow,
    run: () => observeOnce(connection(flow), flow.options.privateDataRoot, selected),
    requests: () => readFile(join(flow.control, "requests.jsonl"), "utf8"),
  }
}

export function connection(flow: ManagedWorkflow) {
  const { subscriptionLogin, subscriptionConnections } = flow.storage
  return {
    installation: flow.authority().installationId,
    subscriptionLogin,
    subscriptionConnections,
  }
}
