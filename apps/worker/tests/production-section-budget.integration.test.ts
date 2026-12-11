import { Job, RunBudget } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { generationFixture } from "./managed-generation-fixture.ts"
import { completedInvocation } from "./managed-workflow-fixture.ts"
import { lessonOutput } from "./managed-workflow-outputs.ts"

it("shares the setup's 64 reservations across earlier work, section generation and verification", async () => {
  // Given
  const { flow, outline } = await generationFixture({ sections: 2 })
  const before = (await flow.requests()).length
  const first = completedInvocation(await flow.invoke(lessonOutput(flow, 0)))
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  const setup = flow.storage.sources.getSetup(flow.setupId)
  if (!setup) throw new TypeError("Missing reviewed setup")
  const used = flow.storage.execution
    .listSetupJobs(flow.setupId)
    .flatMap((job) => flow.storage.execution.listAttempts(job.runId)).length
  for (let index = used; index < 64; index++) {
    const id = `prior-${index}`
    flow.storage.execution.appendRun({
      id,
      inputRevisionId: outline.id,
      budget: RunBudget.parse({ maxCalls: 1 }),
      reservedCalls: 1,
      state: "completed",
    })
    flow.storage.execution.appendJob(
      Job.parse({
        ...first,
        id,
        runId: id,
        stage: "analysis",
        promptVersion: setup.analysis.analysisPromptVersion,
        schemaVersion: setup.analysis.analysisSchemaVersion,
      }),
    )
    flow.storage.execution.appendAttempt({
      id: `spent-${index}`,
      runId: id,
      inputRevisionId: outline.id,
      reservation: 1,
      preparedAt: new Date().toISOString(),
      state: "prepared",
    })
  }
  // When
  const second = await flow.invoke()
  // Then
  expect(second).toMatchObject({
    kind: "provider",
    job: { stage: "lesson", state: "paused", reason: "budget-exhausted" },
  })
  if (second.kind !== "provider") throw new TypeError("Missing paused section")
  expect(flow.storage.execution.listAttempts(second.job.runId)).toHaveLength(0)
  expect(
    flow.storage.execution
      .listSetupJobs(flow.setupId)
      .flatMap((job) => flow.storage.execution.listAttempts(job.runId)),
  ).toHaveLength(64)
  expect(await flow.requests()).toHaveLength(before + 2)
  expect(flow.storage.workflow.getLesson(`lesson-${first.id}`)).toBeNull()
  expect(flow.network).not.toHaveBeenCalled()
})
