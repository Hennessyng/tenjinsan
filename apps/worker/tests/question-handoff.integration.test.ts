import { StudySetupRevision } from "@reading-studio/contracts"
import { proposeNormalBatchedDraft } from "@reading-studio/generation"
import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { ProviderReceipt } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { questionsStage, saveQuestions } from "../src/production-questions.ts"
import { questionStageContract } from "../src/question-stage-contract.ts"
import { runManagedProduction } from "./managed-startup-fixture.ts"
import { questionHandoffFixture } from "./question-handoff-fixture.ts"

const fixtures: Awaited<ReturnType<typeof questionHandoffFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function given(cached = true) {
  const fixture = await questionHandoffFixture(cached)
  fixtures.push(fixture)
  return fixture
}

it.each([false, true])(
  "normal startup resumes a consented handoff (cached=%s) without duplicate work",
  async (cached) => {
    const { flow, storage, setup } = await given(cached)
    const baseline = (await flow.requests()).length
    expect(baseline).toBe(cached ? 5 : 0)
    await runManagedProduction(flow, { capacity: flow.capacity })
    expect(storage.interviews.latest(setup.studyId)?.steps[0]?.question.options).toHaveLength(2)
    expect(await flow.requests()).toHaveLength(7)
    const before = storage.execution.listSetupJobs(setup.id)
    await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
    expect(storage.execution.listSetupJobs(setup.id)).toEqual(before)
    expect(before.filter((job) => job.stage === "analysis")).toHaveLength(6)
    expect(before.filter((job) => job.stage === "questions")).toHaveLength(1)
    expect(before.every((job) => job.state === "completed")).toBe(true)
    expect(before.flatMap((job) => storage.execution.listAttempts(job.runId))).toHaveLength(7)
    expect(await flow.requests()).toHaveLength(7)
    expect(flow.network).not.toHaveBeenCalled()
  },
  12000,
)

it("normal startup reuses a completed questions receipt and adds only its mandatory original check", async () => {
  const { flow, storage, setup, grant, pipeline, worker } = await given()
  queueQuestions(storage, setup.id, grant.id, pipeline.prepare(setup.id, grant.id))
  await worker(false).runNext()
  const question = storage.execution
    .listSetupJobs(setup.id)
    .find((job) => job.stage === "questions")
  if (!question) throw new TypeError("Missing completed question generation")
  const attempts = storage.execution.listAttempts(question.runId)
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  expect(await flow.requests()).toHaveLength(6)
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect(storage.interviews.latest(setup.studyId)).toBeNull()
  expect(
    storage.execution.listSetupJobs(setup.id).filter((job) => job.id.startsWith("check-")),
  ).toHaveLength(1)
  expect(await flow.requests()).toHaveLength(6)
  await runManagedProduction(flow, { capacity: flow.capacity })
  expect(storage.interviews.latest(setup.studyId)?.steps[0]?.question.options).toHaveLength(2)
  expect(storage.execution.listAttempts(question.runId)).toEqual(attempts)
  expect(await flow.requests()).toHaveLength(7)
  const jobs = storage.execution.listSetupJobs(setup.id)
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect(storage.execution.listSetupJobs(setup.id)).toEqual(jobs)
})

it("preserves an incompatible bank and saved answer instead of silently accepting another context", async () => {
  const { flow, storage, setup, grant, pipeline, fixture } = await given()
  const analysis = pipeline.prepare(setup.id, grant.id)
  const jobs = storage.execution.listSetupJobs(setup.id)
  const bank = storage.interviews.create({
    id: "retained-bank",
    studyId: setup.studyId,
    analysisRevisionId: analysis.id,
    contextRevisionId: "older-context",
    groups: [{ id: "focus", label: { en: "Focus", ja: "焦点" } }],
    shortlist: [fixture.question.id],
    steps: [{ groupId: "focus", purpose: "preference", question: fixture.question }],
  })
  storage.interviews.save({
    studyId: setup.studyId,
    interviewId: bank.id,
    answer: fixture.submission.answer,
  })
  const answers = storage.interviews.answers(bank.id)
  expect(() => queueQuestions(storage, setup.id, grant.id, analysis)).toThrow(/incompatible/i)
  expect(storage.interviews.latest(setup.studyId)).toEqual(bank)
  expect(storage.interviews.answers(bank.id)).toEqual(answers)
  expect(storage.execution.listSetupJobs(setup.id)).toEqual(jobs)
  expect(await flow.requests()).toHaveLength(5)
})

it("rejects saving a questions receipt over an existing bank with different context", async () => {
  const { storage, setup, grant, pipeline, worker, fixture } = await given()
  const analysis = pipeline.prepare(setup.id, grant.id)
  queueQuestions(storage, setup.id, grant.id, analysis)
  await worker(false).runNext()
  const job = storage.execution.listSetupJobs(setup.id).find((entry) => entry.stage === "questions")
  if (!job) throw new TypeError("Missing completed question job")
  const bank = storage.interviews.create({
    id: "retained-bank",
    studyId: setup.studyId,
    analysisRevisionId: analysis.id,
    contextRevisionId: "older-context",
    groups: [{ id: "focus", label: { en: "Focus", ja: "焦点" } }],
    shortlist: [fixture.question.id],
    steps: [{ groupId: "focus", purpose: "preference", question: fixture.question }],
  })
  expect(() => saveQuestions(storage, job)).toThrow(/incompatible/i)
  expect(storage.interviews.latest(setup.studyId)).toEqual(bank)
})

it("startup blocks an incompatible bank before scheduling any replacement analysis", async () => {
  const { flow, storage, setup, fixture } = await given()
  storage.interviews.create({
    id: "retained-bank",
    studyId: setup.studyId,
    analysisRevisionId: fixture.question.analysisRevisionId,
    contextRevisionId: "older-context",
    groups: [{ id: "focus", label: { en: "Focus", ja: "焦点" } }],
    shortlist: [fixture.question.id],
    steps: [{ groupId: "focus", purpose: "preference", question: fixture.question }],
  })
  const { batchedVerificationReserve: _reserve, ...unbound } = setup
  const { batchReserveId: _reserveId, ...processing } = setup.analysis.processing ?? {}
  const normalization = storage.sources.getNormalization(setup.analysis.normalizationRevisionId)
  if (!normalization) throw new TypeError("Missing replacement original")
  const proposed = await proposeNormalBatchedDraft({
    setup: StudySetupRevision.parse({
      ...unbound,
      id: "changed-setup",
      analysis: {
        ...setup.analysis,
        processing,
        settings: { ...setup.analysis.settings, maxOutputTokens: 999 },
      },
    }),
    normalization,
    capacity: flow.capacity,
    cap: 64,
    used: 0,
  })
  if (proposed.kind !== "ready") throw new TypeError("Missing replacement reserve")
  const changed = storage.sources.appendSetup({
    record: proposed.setup,
    parentRevisionId: setup.id,
  })
  const grant = storage.sources.getGrant(flow.grantId)
  if (!grant) throw new TypeError("Missing original grant")
  storage.sources.appendGrant({ ...grant, id: "changed-grant", setupRevisionId: changed.id })
  await runManagedProduction(flow, { capacity: flow.capacity, signal: AbortSignal.abort() })
  expect(storage.execution.listSetupJobs(changed.id)).toEqual([])
  expect(storage.interviews.latest(setup.studyId)?.id).toBe("retained-bank")
  expect(await flow.requests()).toHaveLength(5)
})

it("does not admit output whose deduplicated choice bounds are unusable", async () => {
  const { storage, setup, grant, pipeline, worker } = await given()
  queueQuestions(storage, setup.id, grant.id, pipeline.prepare(setup.id, grant.id))
  await worker(false).runNext()
  const job = storage.execution.listSetupJobs(setup.id).find((entry) => entry.stage === "questions")
  if (!job) throw new TypeError("Missing generated questions")
  const attempt = storage.execution.listAttempts(job.runId)[0]
  const body = attempt && storage.execution.getAttemptReceipt(attempt.id)
  if (!body) throw new TypeError("Missing generation receipt")
  const receipt = ProviderReceipt.parse(JSON.parse(new TextDecoder().decode(body)))
  if (receipt.kind !== "output") throw new TypeError("Missing output")
  const valid = questionStageContract(storage, job).schema.parse(JSON.parse(receipt.text))
  const lens = valid.lenses[0]
  const option = lens?.options[0]
  if (!lens || !option) throw new TypeError("Missing lens")
  const invalid = {
    ...valid,
    lenses: [
      {
        ...lens,
        mode: "multi",
        maxSelections: 2,
        options: [
          { ...option, id: "one" },
          { ...option, id: "two" },
        ],
      },
    ],
  }
  expect(questionsStage(storage, job).schema.safeParse(invalid).success).toBe(false)
})
