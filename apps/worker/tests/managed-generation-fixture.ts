import { randomUUID } from "node:crypto"
import { queueGenerationStage } from "@reading-studio/generation/provider-stages"
import { afterEach, vi } from "vitest"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"
import {
  completedInvocation,
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "./managed-workflow-fixture.ts"
import { approveBrief, outlineOutput } from "./managed-workflow-outputs.ts"
import { preparedQuestions } from "./managed-workflow-steps.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

export async function generationFixture(
  input: { readonly sections?: number; readonly queue?: boolean } = {},
) {
  const flow = await managedWorkflowFixture()
  resources.push(flow)
  await preparedQuestions(flow)
  const brief = approveBrief(flow)
  const content = outlineOutput(flow, brief.id)
  const section = content.sections[0]
  if (!section) throw new TypeError("Missing authored section")
  queueGenerationStage(flow.storage, "outline", brief.id, flow.setupId, flow.grantId)
  completedInvocation(
    await flow.invoke({
      ...content,
      sections: Array.from({ length: input.sections ?? 1 }, (_, index) => ({
        ...section,
        id: `section-${index + 1}`,
      })),
    }),
  )
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  const outline = flow.storage.outlines.current(flow.studyId)
  if (outline?.status !== "pending") throw new TypeError("Missing verified pending outline")
  flow.storage.outlines.decide({
    studyId: flow.studyId,
    revisionId: outline.draft.id,
    action: "approve",
  })
  if (input.queue !== false)
    queueGenerationStage(flow.storage, "lesson", outline.draft.id, flow.setupId, flow.grantId)
  return { flow, outline: outline.draft }
}

export function generationWorker(
  flow: ManagedWorkflow,
  input: {
    readonly clock: () => Date
    readonly beforeValidated?: () => void
  },
) {
  return new WorkerRuntime({
    storage: flow.storage,
    clock: input.clock,
    leaseDurationMs: 120000,
    tokenFactory: randomUUID,
    attemptIdFactory: () => randomUUID(),
    resolveStage: async (job) => {
      const stage = await resolveProductionStage({ ...flow.authority(), clock: input.clock }, job)
      if (stage.kind !== "structured") throw new TypeError("Expected production structured stage")
      return {
        ...stage,
        request: {
          ...stage.request,
          onValidated: () => {
            input.beforeValidated?.()
            stage.request.onValidated?.(job)
          },
        },
      }
    },
  })
}
