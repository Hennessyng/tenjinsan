import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  completedInvocation,
  type ManagedWorkflow,
  managedWorkflowFixture,
} from "./managed-workflow-fixture.ts"
import { questionOutput } from "./managed-workflow-outputs.ts"
import { pendingQuestions, preparedAnalysis } from "./managed-workflow-steps.ts"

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

it("repairs question schema within its durable allowance but does not save an unverified bank", async () => {
  // Given
  const flow = await fixture()
  await preparedAnalysis(flow)
  const job = pendingQuestions(flow)
  const before = (await flow.requests()).length
  // When
  const result = completedInvocation(await flow.invoke("not-json", questionOutput(flow, job)))
  // Then
  expect(result.stage).toBe("questions")
  expect(flow.storage.execution.listAttempts(job.runId)).toHaveLength(2)
  expect(flow.storage.execution.getRun(job.runId)?.reservedCalls).toBe(2)
  expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
  const requests = await flow.requests()
  expect(requests).toHaveLength(before + 2)
  const repair = requests
    .at(-1)
    ?.input.flatMap((item) => item.text.split("\n"))
    .flatMap((line) => {
      try {
        const value: unknown = JSON.parse(line)
        return z
          .object({ schemaRepair: z.object({ issues: z.array(z.unknown()).min(1) }) })
          .safeParse(value).success
          ? [value]
          : []
      } catch (error) {
        if (error instanceof SyntaxError) return []
        throw error
      }
    })
  expect(repair).toHaveLength(1)
  expect(flow.login).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it.each(["supported", "overstated"] as const)(
  "reopens the question support gate without repeating generation (%s)",
  async (verdict) => {
    // Given
    const flow = await fixture()
    await preparedAnalysis(flow)
    const job = pendingQuestions(flow)
    completedInvocation(await flow.invoke(questionOutput(flow, job)))
    expect(flow.storage.interviews.latest(flow.studyId)).toBeNull()
    expect(await flow.requests()).toHaveLength(6)
    await flow.reopen()
    expect(await flow.requests()).toHaveLength(6)
    expect(
      flow.storage.execution
        .listSetupJobs(flow.setupId)
        .filter((entry) => entry.stage === "questions"),
    ).toHaveLength(1)
    // When
    completedInvocation(await flow.invoke({ fixtureAction: verdict }))
    // Then
    expect(await flow.requests()).toHaveLength(7)
    expect(flow.storage.execution.listAttempts(job.runId)).toHaveLength(1)
    const bank = flow.storage.interviews.latest(flow.studyId)
    expect(bank === null).toBe(verdict !== "supported")
    if (bank) {
      expect(bank.analysisRevisionId).toBe(flow.analysis().id)
      expect(bank.steps[0]?.question.analysisRevisionId).toBe(flow.analysis().id)
      expect(bank.steps[0]?.question.prompt.ja.length).toBeGreaterThan(0)
      expect(flow.analysis().claims[0]?.sources[0]?.pageLabel).toBeUndefined()
    } else expect(flow.storage.setupScheduling.failure(flow.grantId)).toBe("analysis-incomplete")
    expect(flow.login).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  },
)
