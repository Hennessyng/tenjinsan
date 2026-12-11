import { queueGenerationStage } from "@reading-studio/generation/provider-stages"
import {
  LocalSubscriptionAdapter,
  ProviderRunner,
  type StructuredRequest,
} from "@reading-studio/providers"
import { vi } from "vitest"
import { resolveProductionStage } from "../src/production-stage.ts"
import { managedWorkflowFixture } from "./managed-workflow-fixture.ts"
import { approveBrief, outlineOutput } from "./managed-workflow-outputs.ts"
import { preparedQuestions } from "./managed-workflow-steps.ts"

export async function managedOutlineSafetyFixture() {
  const flow = await managedWorkflowFixture()
  await preparedQuestions(flow)
  const brief = approveBrief(flow)
  const good = outlineOutput(flow, brief.id)
  queueGenerationStage(flow.storage, "outline", brief.id, flow.setupId, flow.grantId)
  const job = flow.storage.execution
    .listSetupJobs(flow.setupId)
    .find((entry) => entry.stage === "outline")
  if (!job) throw new TypeError("Missing managed outline job")
  return { flow, storage: flow.storage, brief, good, job, close: flow.close }
}

export async function executeManagedOutline(
  fixture: Awaited<ReturnType<typeof managedOutlineSafetyFixture>>,
  texts: readonly string[],
  sizing?: (request: StructuredRequest, nativeBytes: number) => Promise<number>,
) {
  const { flow, storage } = fixture
  await flow.respond(...texts)
  const claimed = storage.execution.claimNextJob({
    token: "outline-safety",
    now: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  })
  if (claimed?.state !== "running" || claimed.id !== fixture.job.id)
    throw new TypeError("Missing outline claim")
  const stage = await resolveProductionStage(flow.authority(), claimed)
  if (stage.kind !== "structured") throw new TypeError("Expected production outline stage")
  const adapter = new LocalSubscriptionAdapter(flow.authority(), claimed)
  if (sizing) {
    const measure = adapter.measure.bind(adapter)
    vi.spyOn(adapter, "measure").mockImplementation(async (request) =>
      sizing(request, await measure(request)),
    )
  }
  const requests: StructuredRequest[] = []
  const dispatch = adapter.dispatch.bind(adapter)
  vi.spyOn(adapter, "dispatch").mockImplementation(async (request) => {
    requests.push(request)
    return dispatch(request)
  })
  const runner = new ProviderRunner({
    ...flow.authority(),
    adapters: { "chatgpt-subscription": adapter },
  })
  const result = await runner.execute(claimed, stage.request)
  return { result, requests }
}
