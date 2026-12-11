import { DiscoveryDraft } from "@reading-studio/generation/questions"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { persistedQuestionIdentity } from "../src/persisted-question-identity.ts"
import { questionsStage, saveQuestions } from "../src/production-questions.ts"
import { questionStageContract } from "../src/question-stage-contract.ts"
import { managedQuestionIdentityFixture } from "./managed-question-identity-fixture.ts"
import { questionIdentityFixture } from "./question-identity-fixture.ts"
import { referenceDraft } from "./question-reference-fixture.ts"

const resources: ReturnType<typeof questionIdentityFixture>[] = []
const currentResources: Awaited<ReturnType<typeof managedQuestionIdentityFixture>>[] = []
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new TypeError("Network forbidden")
    }),
  )
})
afterEach(async () => {
  try {
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    for (const resource of resources.splice(0)) resource.close()
    for (const fixture of currentResources.splice(0)) await fixture.close()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})
function given() {
  const fixture = questionIdentityFixture()
  resources.push(fixture)
  const current = fixture.scope("synthetic-revision-boundary")
  return { fixture, current, wire: referenceDraft(fixture.storage, current) }
}
it("keeps strict domain revision uniqueness but removes provider revision labels from the wire", () => {
  // Given
  const { fixture, current, wire } = given()
  const repeated = {
    ...current.draft,
    lenses: current.draft.lenses.map((lens) => ({
      ...lens,
      revisionId: "synthetic-shared-version",
    })),
  }
  const raw = JSON.stringify(wire)
  const { job } = fixture.capture(current, wire)
  expect(DiscoveryDraft.safeParse(repeated).success).toBe(false)
  // When
  const output = questionStageContract(fixture.storage, job).parse(wire)
  // Then
  expect(output.lenses.map((lens) => lens.revisionId)).toEqual(
    current.draft.lenses.map(
      (_lens, position) =>
        persistedQuestionIdentity({
          setup: current.setup,
          analysisRevisionId: current.analysis.id,
          contextRevisionId: job.inputRevisionId,
          position,
        }).revisionId,
    ),
  )
  expect(wire.lenses.every((lens) => !Object.hasOwn(lens, "revisionId"))).toBe(true)
  expect(questionStageContract(fixture.storage, job).parse(wire)).toEqual(output)
  expect(JSON.stringify(wire)).toBe(raw)
  expect(questionsStage(fixture.storage, job).schema.safeParse(repeated).success).toBe(false)
})

it("persists distinct immutable application revisions without another dispatch and replays identically", async () => {
  // Given
  const fixture = await managedQuestionIdentityFixture()
  currentResources.push(fixture)
  const current = await fixture.scope("synthetic-revision-boundary")
  const { job, replay, receipts } = await fixture.capture(current, true)
  if (!replay) throw new TypeError("Missing current check replay")
  const attempts = fixture.storage.execution.listAttempts(job.runId)
  const checkAttempts = fixture.storage.execution.listAttempts(replay.runId)
  const before = receipts()
  // When
  const result = await fixture.worker().runNext()
  // Then
  expect(result).toMatchObject({ kind: "provider", job: { state: "completed" } })
  expect(fixture.storage.interviews.latest(current.setup.studyId)).toBeNull()
  saveQuestions(fixture.storage, job)
  const saved = fixture.storage.interviews.latest(current.setup.studyId)
  expect(saved?.steps).toHaveLength(2)
  expect(new Set(saved?.steps.map((step) => step.question.revisionId)).size).toBe(2)
  expect(fixture.storage.execution.listAttempts(job.runId)).toEqual(attempts)
  expect(fixture.storage.execution.listAttempts(replay.runId)).toEqual(checkAttempts)
  expect(receipts()).toEqual(before)
  expect(fixture.dispatch).not.toHaveBeenCalled()
  const counts = fixture.storage.counts()
  saveQuestions(fixture.storage, job)
  expect(fixture.storage.counts()).toEqual(counts)
  expect(await fixture.flow.requests()).toHaveLength(7)
})

it("cannot request a reference by changing quote bytes at an otherwise approved range", () => {
  // Given
  const { fixture, current, wire } = given()
  const { job } = fixture.capture(current, wire)
  const span = current.draft.lenses[0]?.sources[0]
  if (!span) throw new TypeError("Synthetic approved span missing")
  const changed = {
    ...span,
    originalFragment: `${span.originalFragment.startsWith("X") ? "Y" : "X"}${span.originalFragment.slice(1)}`,
  }
  const contract = questionStageContract(fixture.storage, job)
  // When / Then
  expect(() => contract.catalog.reference(changed)).toThrow()
  expect(
    contract.schema.safeParse({
      ...wire,
      lenses: wire.lenses.map((lens) => ({ ...lens, sources: [changed] })),
    }).success,
  ).toBe(false)
  expect(fixture.storage.interviews.latest(current.setup.studyId)).toBeNull()
})
