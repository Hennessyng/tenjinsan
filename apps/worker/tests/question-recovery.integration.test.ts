import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { savedSetupDecision } from "@reading-studio/server/study-setup-send"
import { afterEach, expect, it, vi } from "vitest"
import { generationWorker } from "./managed-generation-fixture.ts"
import { runManagedProduction } from "./managed-startup-fixture.ts"
import { questionHandoffFixture } from "./question-handoff-fixture.ts"

const fixtures: Awaited<ReturnType<typeof questionHandoffFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function given() {
  const fixture = await questionHandoffFixture(true)
  fixtures.push(fixture)
  queueQuestions(
    fixture.storage,
    fixture.setup.id,
    fixture.grant.id,
    fixture.pipeline.prepare(fixture.setup.id, fixture.grant.id),
  )
  return fixture
}

it("recovers a crash after verified questions receipts and before bank persistence with no repeated attempt", async () => {
  const { flow, storage, setup, worker } = await given()
  await worker().runNext()
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  const persistence = vi.spyOn(storage.interviews, "create").mockImplementationOnce(() => {
    throw new TypeError("Synthetic persistence interruption")
  })
  await expect(worker(true, () => new Date(Date.now() - 240000)).runNext()).rejects.toThrow(
    "Synthetic persistence interruption",
  )
  persistence.mockRestore()
  const job = storage.execution.listSetupJobs(setup.id).find((entry) => entry.stage === "questions")
  if (!job) throw new TypeError("Missing question generation")
  const attempts = storage.execution.listAttempts(job.runId)
  expect(attempts.map((attempt) => attempt.state)).toEqual(["response-received"])
  expect(await flow.requests()).toHaveLength(7)
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect(storage.interviews.latest(setup.studyId)?.steps).toHaveLength(1)
  expect(storage.execution.listAttempts(job.runId)).toEqual(attempts)
  expect(storage.execution.getJob(job.id)?.state).toBe("completed")
  expect(storage.counts().questions).toBe(1)
  expect(await flow.requests()).toHaveLength(7)
})

it("replays an expired generation lease from its receipt, then performs only the required original check", async () => {
  const { flow, storage, setup } = await given()
  const clock = () => new Date(Date.now() - 240000)
  await expect(
    generationWorker(flow, {
      clock,
      beforeValidated: () => {
        throw new TypeError("Synthetic receipt checkpoint interruption")
      },
    }).runNext(),
  ).rejects.toThrow("Synthetic receipt checkpoint interruption")
  const job = storage.execution.listSetupJobs(setup.id).find((entry) => entry.stage === "questions")
  if (!job) throw new TypeError("Missing interrupted question job")
  const before = storage.execution.listAttempts(job.runId)
  expect(before).toMatchObject([{ state: "response-received" }])
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  expect(await flow.requests()).toHaveLength(6)
  await runManagedProduction(flow, { capacity: flow.capacity })
  expect(storage.interviews.latest(setup.studyId)?.steps).toHaveLength(1)
  expect(storage.execution.getJob(job.id)?.state).toBe("completed")
  expect(storage.execution.listAttempts(job.runId)).toEqual(before)
  expect(await flow.requests()).toHaveLength(7)
})

it("retains an unknown external questions outcome for explicit resolution on normal startup", async () => {
  const { flow, storage, setup, worker } = await given()
  const now = new Date().toISOString()
  const job = storage.execution.claimNextJob({
    token: "synthetic-lease",
    now,
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  })
  if (job?.state !== "running") throw new TypeError("Missing synthetic claim")
  const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now }
  storage.execution.reserveAttempt({
    ...lease,
    attemptId: "unknown-question-attempt",
    preparedAt: now,
  })
  storage.execution.markAttemptDispatching({
    ...lease,
    attemptId: "unknown-question-attempt",
    dispatchedAt: now,
  })
  storage.execution.pauseUnknownProviderJob(lease)
  const before = storage.execution.listAttempts(job.runId)
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect((await worker().runNext()).kind).toBe("idle")
  expect(storage.execution.listAttempts(job.runId)).toEqual(before)
  expect(storage.execution.getJob(job.id)).toMatchObject({
    state: "paused",
    reason: "outcome_unknown",
    usage: { kind: "unknown" },
  })
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  expect(savedSetupDecision(storage, setup, job.grant.id)).toMatchObject({
    analysisProgress: "questions-unknown",
    canResume: false,
  })
  expect(await flow.requests()).toHaveLength(5)
})

it("reuses a compatible verified bank and preserves its answer through repeated recovery", async () => {
  const { flow, storage, setup, grant, pipeline, worker } = await given()
  await worker().runNext()
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  await worker().runNext()
  const bank = storage.interviews.latest(setup.studyId)
  const question = bank?.steps[0]?.question
  const option = question?.options[0]
  if (!bank || !question || !option) throw new TypeError("Missing verified bank")
  storage.interviews.save({
    studyId: setup.studyId,
    interviewId: bank.id,
    answer: {
      kind: "choice",
      questionId: question.id,
      questionRevisionId: question.revisionId,
      optionIds: [option.id],
    },
  })
  const answers = storage.interviews.answers(bank.id)
  const counts = storage.counts()
  queueQuestions(storage, setup.id, grant.id, pipeline.prepare(setup.id, grant.id))
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect(storage.interviews.latest(setup.studyId)).toEqual(bank)
  expect(storage.interviews.answers(bank.id)).toEqual(answers)
  expect(storage.counts()).toEqual(counts)
  expect(await flow.requests()).toHaveLength(7)
})
