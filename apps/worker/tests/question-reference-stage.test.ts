import { Job } from "@reading-studio/contracts"
import { reviewedSourceBlocks, sourceInput } from "@reading-studio/providers"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { questionsStage, saveQuestions } from "../src/production-questions.ts"
import { questionStageContract } from "../src/question-stage-contract.ts"
import { managedQuestionIdentityFixture } from "./managed-question-identity-fixture.ts"
import { questionIdentityFixture } from "./question-identity-fixture.ts"
import { referenceDraft } from "./question-reference-fixture.ts"

const resources: ReturnType<typeof questionIdentityFixture>[] = []
const currentResources: Awaited<ReturnType<typeof managedQuestionIdentityFixture>>[] = []
afterEach(async () => {
  for (const fixture of resources.splice(0)) fixture.close()
  for (const fixture of currentResources.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
function given() {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new TypeError("Network forbidden")
    }),
  )
  const fixture = questionIdentityFixture()
  resources.push(fixture)
  const current = fixture.scope("reference-wire")
  const output = referenceDraft(fixture.storage, current)
  return { fixture, current, output }
}
function strictObjects(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(strictObjects)
  const parsed = z.record(z.string(), z.unknown()).safeParse(value)
  if (!parsed.success) return true
  const node = parsed.data
  const properties = z.record(z.string(), z.unknown()).safeParse(node["properties"])
  if (properties.success) {
    const required = z.array(z.string()).safeParse(node["required"])
    if (
      node["additionalProperties"] !== false ||
      !required.success ||
      Object.keys(properties.data).some((key) => !required.data.includes(key))
    )
      return false
  }
  return Object.values(node).every(strictObjects)
}
it("validates reference-only wire and hydrates exact approved spans through recorded-receipt recovery", async () => {
  // Given
  const fixture = await managedQuestionIdentityFixture()
  currentResources.push(fixture)
  const current = await fixture.scope("reference-wire")
  const output = current.wire
  const { job, replay, receipts } = await fixture.capture(current, true)
  if (!replay) throw new TypeError("Missing verification receipt replay")
  const attempts = fixture.storage.execution.listAttempts(job.runId)
  const checked = fixture.storage.execution.listAttempts(replay.runId)
  const before = receipts()
  // When
  const result = await fixture.worker().runNext()
  // Then
  expect(result).toMatchObject({ kind: "provider", job: { state: "completed" } })
  expect(fixture.storage.interviews.latest(current.setup.studyId)).toBeNull()
  const hydrated = questionStageContract(fixture.storage, job).parse(output)
  expect(
    hydrated.lenses.every((lens) =>
      lens.sources.every(
        (span) => JSON.stringify(span) === JSON.stringify(current.analysis.claims[0]?.sources[0]),
      ),
    ),
  ).toBe(true)
  saveQuestions(fixture.storage, job)
  expect(fixture.storage.interviews.latest(current.setup.studyId)?.steps).toHaveLength(2)
  expect(fixture.storage.execution.listAttempts(job.runId)).toEqual(attempts)
  expect(fixture.storage.execution.listAttempts(replay.runId)).toEqual(checked)
  expect(receipts()).toEqual(before)
  expect(await fixture.flow.requests()).toHaveLength(7)
  expect(fixture.dispatch).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})
it("exports a strict required-only wire without quote or revision fields", () => {
  // Given
  const { fixture, current } = given()
  const { job } = fixture.capture(current)
  // When
  const schema = z.toJSONSchema(questionsStage(fixture.storage, job).schema, { reused: "ref" })
  const wire = JSON.stringify(schema)
  // Then
  expect(wire).toContain('"evidenceRefs"')
  expect(wire).not.toContain('"originalFragment"')
  expect(wire).not.toContain('"pageLabel"')
  expect(wire).not.toContain('"revisionId"')
  expect(strictObjects(schema)).toBe(true)
})
it("refuses quote-bearing legacy receipts rather than silently mapping them", () => {
  // Given
  const { fixture, current } = given()
  const { job } = fixture.capture(current, current.draft)
  const before = fixture.storage.counts()
  // When / Then
  expect(questionsStage(fixture.storage, job).schema.safeParse(current.draft).success).toBe(false)
  expect(() => saveQuestions(fixture.storage, job)).toThrow()
  expect(fixture.storage.counts()).toEqual(before)
})

it("does not build a contract for a job carrying another setup context", () => {
  // Given
  const { fixture, current } = given()
  const { job } = fixture.capture(current)
  const foreign = Job.parse({ ...job, inputRevisionId: "foreign-synthetic-context" })
  // When / Then
  expect(() => questionsStage(fixture.storage, foreign)).toThrow("unauthorized")
  expect(fixture.storage.interviews.latest(current.setup.studyId)).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it("does not append uncited raw ranges beyond the approved evidence catalog", () => {
  // Given
  const { fixture, current } = given()
  const { job } = fixture.capture(current)
  const normalization = fixture.storage.sources.getNormalization(
    current.setup.analysis.normalizationRevisionId,
  )
  const span = current.analysis.claims[0]?.sources[0]
  if (!normalization || !span) throw new TypeError("Synthetic approved evidence missing")
  const stage = questionsStage(fixture.storage, job)
  // When
  const transmitted = sourceInput(
    reviewedSourceBlocks(current.setup, normalization),
    stage.sourceWindow,
  )
  // Then
  expect(transmitted).toHaveLength(1)
  expect(transmitted[0]).toMatchObject({
    blockId: span.blockId,
    start: span.start,
    end: span.end,
    text: span.originalFragment,
  })
})
