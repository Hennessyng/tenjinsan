import { contentDigest, Question } from "@reading-studio/contracts"
import { generateQuestions } from "@reading-studio/generation/questions"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { advanceQuestionHandoff } from "../src/production-handoffs.ts"
import { saveQuestions } from "../src/production-questions.ts"
import { managedQuestionIdentityFixture } from "./managed-question-identity-fixture.ts"

const fixtures: Awaited<ReturnType<typeof managedQuestionIdentityFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    expect(fixture.flow.network).not.toHaveBeenCalled()
    expect(fixture.flow.login).not.toHaveBeenCalled()
    await fixture.close()
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function given() {
  const fixture = await managedQuestionIdentityFixture()
  fixtures.push(fixture)
  return fixture
}

it.each([false, true])(
  "scopes reused model IDs across studies (same analysis settings: %s), preserving old banks and answers",
  async (shared) => {
    const { storage, scope, capture, legacy, flow, dispatch } = await given()
    const prior = await scope("prior")
    const bank = legacy(prior)
    const question = bank.steps[0]?.question
    const option = question?.options[0]
    if (!question || !option) throw new TypeError("Missing historical choice")
    storage.interviews.save({
      studyId: prior.setup.studyId,
      interviewId: bank.id,
      answer: {
        kind: "choice",
        questionId: question.id,
        questionRevisionId: question.revisionId,
        optionIds: [option.id],
      },
    })
    const answers = storage.interviews.answers(bank.id)
    const old = storage.workflow.getQuestion(question.revisionId)
    const current = await scope("current", shared)
    expect(current.analysis.id).not.toBe(prior.analysis.id)
    const { job } = await capture(current)
    expect(storage.interviews.latest(current.setup.studyId)).toBeNull()
    const attempts = storage.execution.listAttempts(job.runId)
    const calls = (await flow.requests()).length
    expect(calls).toBe(12)
    saveQuestions(storage, job)
    const saved = storage.interviews.latest(current.setup.studyId)
    expect(saved?.steps).toHaveLength(2)
    expect(
      saved?.steps.every(
        (step) =>
          !bank.steps.some(
            (priorStep) =>
              priorStep.question.id === step.question.id ||
              priorStep.question.revisionId === step.question.revisionId,
          ),
      ),
    ).toBe(true)
    expect(
      saved?.shortlist.every((id) => saved.steps.some((step) => step.question.id === id)),
    ).toBe(true)
    expect(storage.interviews.latest(prior.setup.studyId)).toEqual(bank)
    expect(storage.interviews.answers(bank.id)).toEqual(answers)
    expect(storage.workflow.getQuestion(question.revisionId)).toEqual(old)
    expect(storage.execution.listAttempts(job.runId)).toEqual(attempts)
    expect(await flow.requests()).toHaveLength(calls)
    expect(dispatch).not.toHaveBeenCalled()
  },
)

it("replays identical partial persistence without another attempt or rewriting questions", async () => {
  const { storage, scope, capture, flow, dispatch } = await given()
  const current = await scope("current")
  const { job } = await capture(current)
  const persistence = vi.spyOn(storage.interviews, "create").mockImplementationOnce(() => {
    throw new TypeError("Synthetic interruption")
  })
  expect(() => saveQuestions(storage, job)).toThrow("Synthetic interruption")
  persistence.mockRestore()
  const count = storage.counts().questions
  const attempts = storage.execution.listAttempts(job.runId)
  const calls = (await flow.requests()).length
  saveQuestions(storage, job)
  const bank = storage.interviews.latest(current.setup.studyId)
  saveQuestions(storage, job)
  expect(bank?.steps).toHaveLength(2)
  expect(count).toBe(2)
  expect(storage.counts().questions).toBe(count)
  expect(storage.interviews.latest(current.setup.studyId)).toEqual(bank)
  expect(storage.execution.listAttempts(job.runId)).toEqual(attempts)
  expect(await flow.requests()).toHaveLength(calls)
  expect(dispatch).not.toHaveBeenCalled()
})

it("refuses an occupied application slot before writing any new question and keeps unrelated work processable", async () => {
  const { storage, scope, capture, local, worker, dispatch } = await given()
  const current = await scope("current")
  const model = generateQuestions(current.input, current.draft)
  const lens = model.lenses[1]
  if (!lens) throw new TypeError("Missing second lens")
  const digest = contentDigest(
    JSON.stringify([
      current.setup.studyId,
      current.setup.id,
      current.analysis.id,
      current.input.context.revisionId,
      1,
    ]),
  )
  const occupied = Question.parse({
    ...lens.question,
    id: `question-${digest}`,
    revisionId: `question-revision-${digest}`,
    prompt: { en: "Occupied slot", ja: "使用済み" },
  })
  storage.workflow.appendQuestion({ record: occupied, parentRevisionId: null })
  const { job } = await capture(current)
  local(current)
  expect(() => saveQuestions(storage, job)).toThrowError(
    expect.objectContaining({ code: "question-revision-conflict" }),
  )
  expect((await worker().runNext()).kind).toBe("completed")
  expect(storage.counts().questions).toBe(1)
  expect(storage.workflow.getQuestion(occupied.revisionId)).toEqual(occupied)
  expect(storage.interviews.latest(current.setup.studyId)).toBeNull()
  expect(storage.execution.listAttempts(job.runId)).toHaveLength(1)
  expect(dispatch).not.toHaveBeenCalled()
})

it("records an incompatible bank as a typed refusal and continues unrelated work without redispatch", async () => {
  const { storage, scope, capture, local, worker, dispatch, flow } = await given()
  const current = await scope("current")
  const { job } = await capture(current)
  const model = generateQuestions(current.input, current.draft)
  const bank = storage.interviews.create({
    id: "older-bank",
    studyId: current.setup.studyId,
    analysisRevisionId: current.analysis.id,
    contextRevisionId: "older-context",
    groups: model.groups,
    shortlist: model.shortlist,
    steps: model.lenses.map((lens) => ({
      groupId: lens.groupId,
      purpose: "preference",
      question: lens.question,
    })),
  })
  local(current)
  expect(() => saveQuestions(storage, job)).toThrowError(
    expect.objectContaining({ code: "bank-incompatible" }),
  )
  const logs = vi.spyOn(console, "info").mockImplementation(() => {})
  advanceQuestionHandoff(storage, current.grant, flow.authority())
  expect(
    logs.mock.calls.some(
      ([message]) =>
        typeof message === "string" &&
        z
          .object({
            event: z.literal("question-handoff-blocked"),
            code: z.literal("bank-incompatible"),
          })
          .safeParse(JSON.parse(message)).success,
    ),
  ).toBe(true)
  expect((await worker().runNext()).kind).toBe("completed")
  expect(storage.interviews.latest(current.setup.studyId)).toEqual(bank)
  expect(storage.execution.listAttempts(job.runId)).toHaveLength(1)
  expect(dispatch).not.toHaveBeenCalled()
})

it("lets cancellation win a verified-receipt persistence-refusal race and prevents restart", async () => {
  const { storage, scope, capture, worker, dispatch, flow } = await given()
  const current = await scope("current")
  const { job, replay } = await capture(current, true)
  if (replay?.state !== "running") throw new TypeError("Missing interrupted verification lease")
  const attempts = storage.execution.listAttempts(replay.runId)
  const model = generateQuestions(current.input, current.draft)
  const runtime = worker((store, source, executing) => {
    store.execution.requestCancellation({ jobId: executing.id })
    store.interviews.create({
      id: "incompatible",
      studyId: current.setup.studyId,
      analysisRevisionId: current.analysis.id,
      contextRevisionId: "older",
      groups: model.groups,
      shortlist: model.shortlist,
      steps: model.lenses.map((lens) => ({
        groupId: lens.groupId,
        purpose: "preference",
        question: lens.question,
      })),
    })
    saveQuestions(store, source)
  })
  const result = await runtime.runNext()
  expect(result).toMatchObject({ kind: "provider", job: { id: replay.id, state: "cancelled" } })
  expect((await runtime.runNext()).kind).toBe("idle")
  expect(storage.execution.getJob(replay.id)?.state).toBe("cancelled")
  expect(storage.execution.getJob(job.id)?.state).toBe("completed")
  expect(storage.execution.listAttempts(replay.runId)).toEqual(attempts)
  expect(storage.execution.listAttempts(job.runId)).toHaveLength(1)
  expect(storage.interviews.latest(current.setup.studyId)?.id).toBe("incompatible")
  expect(await flow.requests()).toHaveLength(7)
  expect(dispatch).not.toHaveBeenCalled()
})
