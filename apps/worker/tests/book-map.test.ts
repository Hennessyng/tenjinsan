import { rmSync } from "node:fs"
import { AnalysisCacheInput, analysisCacheKey, contentDigest } from "@reading-studio/contracts"
import { bookMapRequest, prepareBookMapScope } from "@reading-studio/generation"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { afterEach, expect, it } from "vitest"
import { bookMapFixture, FixtureAdapter, fixtureWorker } from "./book-map-fixture.ts"
import { seedBookHistory } from "./book-map-history-fixture.ts"

const fixtures: ReturnType<typeof bookMapFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.storage.close()
    rmSync(fixture.directory, { recursive: true, force: true })
  }
})
function given(text?: string, blocks = 1) {
  const fixture = bookMapFixture(text, blocks)
  fixtures.push(fixture)
  return fixture
}
function receipts(fixture: ReturnType<typeof bookMapFixture>) {
  return fixture.storage.execution
    .listOwnerJobs("owner-1")
    .flatMap((job) =>
      fixture.storage.execution
        .listAttempts(job.runId)
        .map((attempt) => fixture.storage.execution.getAttemptReceipt(attempt.id)),
    )
}

it("reads exact archived maps after reopening but requires re-review instead of resuming v1 execution", async () => {
  const fixture = given("Long source. ".repeat(2000))
  const history = seedBookHistory(fixture)
  const before = receipts(fixture)
  fixture.storage.close()
  fixture.storage = openStorage(fixture)
  const adapter = new FixtureAdapter()
  const { pipeline, worker } = fixtureWorker(fixture.storage, adapter)
  expect(() => pipeline.prepare(history.setup.id, history.grant.id)).toThrow(
    "route-re-review-required",
  )
  expect((await worker.runNext()).kind).toBe("idle")
  const read = fixture.storage.workflow.findSuccessfulAnalysis(history.analysis.cacheKey)
  expect(read).toEqual(history.analysis)
  expect(read?.chapters).toHaveLength(2)
  expect(read?.chapters.every((chapter) => chapter.status === "complete")).toBe(true)
  expect(read?.qualifications).toHaveLength(4)
  expect(adapter.requests).toEqual([])
  expect(receipts(fixture)).toEqual(before)
  expect(receipts(fixture)).toHaveLength(4)
  const source = read?.claims[0]?.sources[0]
  if (!source) throw new TypeError("Missing historical source")
  expect(() => fixture.storage.sources.appendSpan(source)).not.toThrow()
})

it("retains exactly 64 historical reservations and refuses legacy work without another call", async () => {
  const fixture = given("A source sentence. ".repeat(5000), 9)
  const history = seedBookHistory(fixture, { completed: 64 })
  expect(history.windowCount).toBeGreaterThan(64)
  expect(history.reserveNext().kind).toBe("budget-exhausted")
  const before = receipts(fixture)
  expect(before).toHaveLength(64)
  const adapter = new FixtureAdapter()
  const { pipeline, worker } = fixtureWorker(fixture.storage, adapter)
  expect(() => pipeline.prepare(history.setup.id, history.grant.id)).toThrow(
    "route-re-review-required",
  )
  expect((await worker.runNext()).kind).toBe("idle")
  expect(fixture.storage.workflow.getAnalysis(history.analysis.id)?.status).toBe("partial")
  expect(adapter.requests).toEqual([])
  expect(receipts(fixture)).toEqual(before)
})

it("requires re-review for another provider and never forwards cached findings or mutates pinned answers", async () => {
  const fixture = given()
  const first = seedBookHistory(fixture)
  const graph = completeGraphFixtures()
  const question = { ...graph.question, analysisRevisionId: first.analysis.id }
  fixture.storage.workflow.appendQuestion({ record: question, parentRevisionId: null })
  fixture.storage.workflow.appendAnswer({
    id: "answer-pinned",
    studyId: "study-1",
    parentRevisionId: null,
    submission: { question, answer: graph.submission.answer },
  })
  const setup = fixture.storage.sources.appendSetup({
    record: {
      ...first.setup,
      id: "setup-2",
      analysis: { ...first.setup.analysis, provider: "anthropic", model: "claude-sonnet-4-6" },
    },
    parentRevisionId: first.setup.id,
  })
  const adapter = new FixtureAdapter()
  const { pipeline } = fixtureWorker(fixture.storage, adapter)
  expect(() => pipeline.prepare(setup.id, first.grant.id)).toThrow()
  fixture.storage.sources.appendGrant({ ...first.grant, id: "grant-2", setupRevisionId: setup.id })
  const before = receipts(fixture)
  expect(() => pipeline.prepare(setup.id, "grant-2")).toThrow("route-re-review-required")
  expect(adapter.requests).toEqual([])
  expect(receipts(fixture)).toEqual(before)
  const normalization = fixture.storage.sources.getNormalization(
    setup.analysis.normalizationRevisionId,
  )
  if (!normalization) throw new TypeError("Missing retained source")
  const scope = prepareBookMapScope(setup, normalization)
  if (scope.kind !== "ready") throw new TypeError("Missing serialization-only source plan")
  for (const [index, window] of scope.windows.entries()) {
    const request = bookMapRequest(setup, normalization, window)
    expect(JSON.parse(request.prompt.slice(request.prompt.lastIndexOf("\n") + 1))).toEqual([
      {
        editionId: "edition-1",
        normalizationRevisionId: "normalization-1",
        originalFragment: index === 0 ? "Synthetic source text." : "Companion presence matters.",
        ...(index === 0 ? { pageLabel: "1" } : {}),
        blockId: expect.any(String),
        resourcePath: expect.any(String),
        text: expect.any(String),
        start: 0,
        end: expect.any(Number),
      },
    ])
  }
  expect(fixture.storage.workflow.getAnalysis(first.analysis.id)).toEqual(first.analysis)
  expect(fixture.storage.workflow.getAnswer("answer-pinned")?.question.analysisRevisionId).toBe(
    first.analysis.id,
  )
  expect(() =>
    fixture.storage.workflow.appendAnalysis({
      record: { ...first.analysis, claims: [] },
      parentRevisionId: null,
    }),
  ).toThrow()
})

it("keeps historical partial-scope maps readable but blocks fresh subset inference", async () => {
  const fixture = given()
  const first = seedBookHistory(fixture)
  const partial = fixture.storage.sources.appendSetup({
    record: {
      ...first.setup,
      id: "setup-partial",
      analysis: {
        ...first.setup.analysis,
        scope: {
          kind: "partial",
          selected: first.setup.analysis.scope.selected.slice(0, 1),
          exclusions: first.setup.analysis.scope.selected.slice(1),
        },
      },
    },
    parentRevisionId: first.setup.id,
  })
  fixture.storage.sources.appendGrant({
    ...first.grant,
    id: "grant-partial",
    setupRevisionId: partial.id,
  })
  const archived = seedBookHistory(fixture, { setupId: partial.id, grantId: "grant-partial" })
  const before = receipts(fixture)
  const adapter = new FixtureAdapter()
  const { pipeline } = fixtureWorker(fixture.storage, adapter)
  expect(() => pipeline.prepare(partial.id, "grant-partial")).toThrow("route-re-review-required")
  expect(fixture.storage.workflow.getAnalysis(archived.analysis.id)).toEqual(archived.analysis)
  expect(archived.analysis.id).not.toBe(first.analysis.id)
  expect(archived.analysis.chapters).toHaveLength(1)
  expect(fixture.storage.workflow.getAnalysis(first.analysis.id)?.chapters).toHaveLength(2)
  expect(adapter.requests).toEqual([])
  expect(receipts(fixture)).toEqual(before)
  expect(before).toHaveLength(3)
})

it.each(["refused", "invalid-citation"] as const)(
  "retains a visible historical chapter while re-review prevents executing the %s legacy adapter",
  (fault) => {
    const fixture = given()
    const history = seedBookHistory(fixture, { completed: 1 })
    const before = receipts(fixture)
    const adapter = new FixtureAdapter(fault)
    expect(() =>
      fixtureWorker(fixture.storage, adapter).pipeline.prepare(history.setup.id, history.grant.id),
    ).toThrow("route-re-review-required")
    expect(history.analysis.status).toBe("partial")
    expect(history.analysis.chapters.map((chapter) => chapter.status)).toEqual([
      "complete",
      "pending",
    ])
    expect(fixture.storage.workflow.findSuccessfulAnalysis(history.analysis.cacheKey)).toBeNull()
    expect(fixture.storage.workflow.getAnalysis(history.analysis.id)).toEqual(history.analysis)
    expect(receipts(fixture)).toEqual(before)
    expect(adapter.requests).toEqual([])
  },
)

it("misses successful historical cache entries when any analysis identity field changes", () => {
  const fixture = given()
  const { analysis } = seedBookHistory(fixture)
  const input = analysis.cacheInput
  const variants = [
    { editionHash: contentDigest("another edition") },
    { normalizationRevisionId: "normalization-2" },
    {
      scope: {
        kind: "partial",
        selected: input.scope.selected.slice(0, 1),
        exclusions: input.scope.selected.slice(1),
      },
    },
    { provider: "anthropic" },
    { model: "different-model" },
    { analysisPromptVersion: "analysis-2" },
    { analysisSchemaVersion: "analysis-2" },
    ...Object.entries({
      temperature: 1,
      topP: 0.5,
      maxOutputTokens: 500,
      seed: 42,
      reasoningEffort: "high",
    }).map(([key, value]) => ({ settings: { ...input.settings, [key]: value } })),
  ]
  expect(
    variants.map((variant) =>
      fixture.storage.workflow.findSuccessfulAnalysis(
        analysisCacheKey(AnalysisCacheInput.parse({ ...input, ...variant })),
      ),
    ),
  ).toEqual(variants.map(() => null))
  expect(fixture.storage.workflow.findSuccessfulAnalysis(analysis.cacheKey)?.id).toBe(analysis.id)
})
