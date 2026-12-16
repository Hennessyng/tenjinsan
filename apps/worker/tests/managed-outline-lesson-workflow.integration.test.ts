import { queueGenerationStage } from "@reading-studio/generation/provider-stages"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  completedInvocation,
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "./managed-workflow-fixture.ts"
import { approveBrief, lessonOutput, outlineOutput } from "./managed-workflow-outputs.ts"
import { approvedOutline, generatedOutline, preparedQuestions } from "./managed-workflow-steps.ts"

const fixtures: ManagedWorkflow[] = []
afterEach(async () => {
  for (const flow of fixtures.splice(0)) await flow.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function fixture() {
  const flow = await managedWorkflowFixture()
  fixtures.push(flow)
  return flow
}

it("repairs an outline exclusion within allowance without saving or approving unverified output", async () => {
  // Given
  const flow = await fixture()
  await preparedQuestions(flow)
  const brief = approveBrief(flow)
  queueGenerationStage(flow.storage, "outline", brief.id, flow.setupId, flow.grantId)
  const good = outlineOutput(flow, brief.id)
  // When
  const result = completedInvocation(await flow.invoke({ ...good, excludedAreas: [] }, good))
  // Then
  expect(result.stage).toBe("outline")
  expect(flow.storage.execution.getRun(result.runId)?.reservedCalls).toBe(2)
  expect(flow.storage.execution.listAttempts(result.runId)).toHaveLength(2)
  expect(flow.storage.outlines.current(flow.studyId)).toBeNull()
  const requests = await flow.requests()
  expect(requests).toHaveLength(9)
  const repairs = requests
    .at(-1)
    ?.input.flatMap((item) => item.text.split("\n"))
    .flatMap((line) => {
      try {
        const value: unknown = JSON.parse(line)
        const parsed = z
          .object({
            schemaRepair: z.object({ issues: z.array(z.object({ rule: z.string().optional() })) }),
          })
          .safeParse(value)
        return parsed.success ? parsed.data.schemaRepair.issues : []
      } catch (error) {
        if (error instanceof SyntaxError) return []
        throw error
      }
    })
  expect(repairs).toEqual(
    expect.arrayContaining([expect.objectContaining({ rule: "retain-outline-exclusions" })]),
  )
  expect(flow.login).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it("recovers a verified outline draft without treating its provider completion as approval", async () => {
  // Given
  const flow = await fixture()
  const source = await generatedOutline(flow)
  await flow.reopen()
  expect(await flow.requests()).toHaveLength(8)
  expect(flow.storage.outlines.current(flow.studyId)).toBeNull()
  // When
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  // Then
  expect(await flow.requests()).toHaveLength(9)
  expect(flow.storage.execution.listAttempts(source.runId)).toHaveLength(1)
  const draft = flow.storage.outlines.current(flow.studyId)
  if (!draft) throw new TypeError("Missing verified outline")
  expect(draft?.status).toBe("pending")
  expect(draft?.draft.content.sections).toHaveLength(2)
  expect(flow.storage.outlines.approved(draft.draft.id)).toBeNull()
  expect(
    flow.storage.execution.listSetupJobs(flow.setupId).filter((job) => job.stage === "lesson"),
  ).toHaveLength(0)
  expect(flow.login).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it("resumes separate lesson sections and their support checks without repeating completed calls", async () => {
  // Given
  const flow = await fixture()
  const outline = await approvedOutline(flow)
  const first = completedInvocation(await flow.invoke(lessonOutput(flow, 0)))
  expect(first.stage).toBe("lesson")
  expect(first.checkpoint).toBe(first.resultHash)
  expect(await flow.requests()).toHaveLength(10)
  expect(
    flow.storage.execution.listSetupJobs(flow.setupId).filter((job) => job.stage === "lesson"),
  ).toHaveLength(1)
  await flow.reopen()
  expect(await flow.requests()).toHaveLength(10)
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  expect(await flow.requests()).toHaveLength(11)
  const frame = (await flow.requests()).at(-1)?.input[0]?.text.split("\n").at(-1)
  const [check] = z.array(z.unknown()).parse(JSON.parse(frame ?? ""))
  expect(check).toMatchObject({
    interpretations: [{ text: JSON.stringify(lessonOutput(flow, 0)), sources: expect.any(Array) }],
  })
  expect(
    flow.storage.execution.listSetupJobs(flow.setupId).filter((job) => job.stage === "lesson"),
  ).toHaveLength(2)
  const second = completedInvocation(await flow.invoke(lessonOutput(flow, 1)))
  expect(second.stage).toBe("lesson")
  expect(second.checkpoint).toBe(second.resultHash)
  expect(await flow.requests()).toHaveLength(12)
  expect(flow.storage.workflow.getLesson(`lesson-${first.id}`)).toBeNull()
  await flow.reopen()
  expect(await flow.requests()).toHaveLength(12)
  // When
  completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  // Then
  expect(await flow.requests()).toHaveLength(13)
  expect(flow.storage.execution.listAttempts(first.runId)).toHaveLength(1)
  expect(flow.storage.execution.listAttempts(second.runId)).toHaveLength(1)
  const lesson = flow.storage.workflow.getLesson(`lesson-${first.id}`)
  expect(lesson?.outlineRevisionId).toBe(outline.id)
  expect(lesson?.sections.map((section) => section.id)).toEqual(
    outline.content.sections.map((section) => section.id),
  )
  expect(
    lesson?.sections.every(
      (section) => section.content.en.length > 0 && section.content.ja.length > 0,
    ),
  ).toBe(true)
  expect(
    flow.storage.execution.listSetupJobs(flow.setupId).every((job) => job.state === "completed"),
  ).toBe(true)
  expect(flow.login).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})
