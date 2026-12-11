import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { resolveProductionStage } from "../src/production-stage.ts"
import { cacheQuestionReceipt, managedQuestionOutput } from "./managed-question-fixture.ts"
import {
  completedInvocation,
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "./managed-workflow-fixture.ts"
import { pendingQuestions, preparedAnalysis } from "./managed-workflow-steps.ts"

const resources: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of resources.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it.each(["unknown-reference", "duplicate-reference", "wrong-binding", "domain-choice"] as const)(
  "keeps %s feedback finite without quote or native text",
  async (fault) => {
    // Given
    const flow = await managedWorkflowFixture()
    resources.push(flow)
    await preparedAnalysis(flow)
    const valid = managedQuestionOutput(flow, pendingQuestions(flow), 2).wire
    const invalid = structuredClone(valid)
    const lens = invalid.lenses[0]
    if (!lens) throw new TypeError("Synthetic lens missing")
    let value: unknown = invalid
    switch (fault) {
      case "unknown-reference":
        lens.evidenceRefs = ["PRIVATE_REFERENCE_DO_NOT_REFLECT"]
        break
      case "duplicate-reference":
        lens.evidenceRefs = [...lens.evidenceRefs, ...lens.evidenceRefs]
        break
      case "wrong-binding":
        value = { ...invalid, binding: "PRIVATE_BINDING_DO_NOT_REFLECT" }
        break
      case "domain-choice":
        lens.maxSelections = lens.options.length + 1
        break
      default:
        throw new TypeError(`Unknown repair fault: ${fault satisfies never}`)
    }
    const job = cacheQuestionReceipt(flow, value)
    const stage = await resolveProductionStage(flow.authority(), job)
    if (stage.kind !== "structured") throw new TypeError("Expected production question stage")
    await flow.respond(valid)
    // When
    const result = await stage.runner.execute(job, stage.request)
    // Then
    expect(result.state).toBe("completed")
    const requests = await flow.requests()
    expect(requests).toHaveLength(6)
    const encoded = requests
      .at(-1)
      ?.input[0]?.text.split("\n")
      .find((line) => line.startsWith('{"schemaRepair":'))
    const envelope = z
      .object({ schemaRepair: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(encoded ?? "null"))
    const feedback = z
      .object({
        schemaRepair: z.object({
          format: z.literal("json-only"),
          issues: z
            .array(
              z.object({
                path: z.array(z.union([z.string(), z.number()])),
                rule: z.string().optional(),
              }),
            )
            .min(1),
        }),
      })
      .parse(envelope).schemaRepair
    const safe = JSON.stringify(envelope.schemaRepair)
    expect(safe).not.toContain("PRIVATE_")
    expect(safe).not.toContain("originalFragment")
    expect(Buffer.byteLength(safe)).toBeLessThan(2048)
    switch (fault) {
      case "duplicate-reference":
        expect(feedback.issues[0]?.rule).toBe("approved-question-reference")
        break
      case "domain-choice":
        expect(feedback.issues[0]?.rule).toBe("question-choice-contract")
        break
      case "unknown-reference":
        expect(feedback.issues[0]?.path).toEqual(["lenses", 0, "evidenceRefs", 0])
        break
      case "wrong-binding":
        expect(feedback.issues[0]?.path).toEqual(["binding"])
        break
      default:
        throw new TypeError(`Unknown feedback fault: ${fault satisfies never}`)
    }
    expect(flow.storage.execution.listAttempts(job.runId)).toHaveLength(2)
    expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(2)
    expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
    completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
    expect(flow.storage.interviews.latest(flow.studyId)?.steps).toHaveLength(2)
    expect(await flow.requests()).toHaveLength(7)
    expect(flow.network).not.toHaveBeenCalled()
    expect(flow.login).not.toHaveBeenCalled()
  },
)
