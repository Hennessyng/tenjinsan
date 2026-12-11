import { chapterFindings, synthesisFindings } from "@reading-studio/contracts"
import { BookMapPipeline } from "@reading-studio/generation"
import { queueQuestions } from "@reading-studio/generation/queue-questions"
import { openStorage } from "@reading-studio/storage"
import { afterEach, expect, it } from "vitest"
import { advanceQuestionHandoff } from "../src/production-handoffs.ts"
import {
  completeWholeBook,
  fixtureCapacity,
  WholeBookAdapter,
  wholeBookFixture,
  wholeBookWorker,
} from "./whole-book-fixture.ts"

const fixtures: Awaited<ReturnType<typeof wholeBookFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.close()
  }
})

it.each(["supported", "overstated"] as const)(
  "keeps the saved-question handoff conditional on the downstream %s verdict",
  async (verdict) => {
    // Given
    const fixture = await wholeBookFixture()
    fixtures.push(fixture)
    const { analysis } = await completeWholeBook(fixture)
    queueQuestions(fixture.storage, "setup-whole", "grant-whole", analysis)
    const run = wholeBookWorker(fixture, new WholeBookAdapter(verdict))
    const grant = fixture.storage.sources.getGrant("grant-whole")
    if (!grant) throw new TypeError("Missing grant")
    // When
    await run.worker.runNext()
    await run.worker.runNext()
    advanceQuestionHandoff(fixture.storage, grant, {
      localSubscriptions: true,
      capacity: fixtureCapacity,
    })
    // Then
    const bank = fixture.storage.interviews.latest("study-1")
    expect(bank === null).toBe(verdict !== "supported")
    if (bank) expect(bank.steps).toHaveLength(1)
    else expect(fixture.storage.setupScheduling.failure(grant.id)).toBe("analysis-incomplete")
  },
)

it("requires verified route capacity before queueing any new processing version", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const pipeline = new BookMapPipeline({
    storage: fixture.storage,
    ownerId: "owner-1",
    installationId: "installation-1",
    localSubscriptions: true,
  })
  // When / Then
  expect(() => pipeline.prepare("setup-whole", "grant-whole")).toThrow("capacity-unknown")
  expect(fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
})

it("finishes only after complete maps, genuine synthesis and every original-passage verdict", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  // When
  const { analysis, pipeline, adapter } = await completeWholeBook(fixture)
  // Then
  expect(analysis.status).toBe("successful")
  expect(analysis.wholeBook?.phase).toBe("complete")
  expect(analysis.wholeBook?.synthesis?.strategy).toBe("complete-maps-and-original")
  expect(analysis.wholeBook?.verification).toHaveLength(2)
  expect(adapter.requests).toHaveLength(4)
  expect(pipeline.prepare("setup-whole", "grant-whole").id).toBe(analysis.id)
  expect(adapter.requests).toHaveLength(4)
})

it("retains explicit no-claim maps without inventing an argument", async () => {
  // Given
  const fixture = await wholeBookFixture("References: Synthetic A; Synthetic B.")
  fixtures.push(fixture)
  // When
  const { analysis } = await completeWholeBook(fixture, new WholeBookAdapter("supported", true))
  // Then
  expect(analysis.status).toBe("successful")
  expect(analysis.wholeBook?.maps[0]?.claimStatus).toBe("no-claim")
  expect(analysis.claims).toEqual([])
  expect(analysis.wholeBook?.maps[0]?.summary.sources[0]?.originalFragment).toBe("References: ")
})

it("flags semantically overstated interpretations despite valid JSON and exact source offsets", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  // When
  const { analysis } = await completeWholeBook(fixture, new WholeBookAdapter("overstated"))
  // Then
  expect(analysis.status).toBe("partial")
  expect(analysis.wholeBook?.phase).toBe("blocked")
  expect(fixture.storage.workflow.findSuccessfulAnalysis(analysis.cacheKey)).toBeNull()
  expect(
    analysis.wholeBook?.verification
      .flatMap((check) => check.decisions)
      .every((decision) => decision.verdict === "overstated"),
  ).toBe(true)
})

it("reopens completed work without dispatching it again and loads neighboring originals for verification", async () => {
  // Given
  const fixture = await wholeBookFixture("The claim. But its exception remains.", 3)
  fixtures.push(fixture)
  const adapter = new WholeBookAdapter()
  const initial = wholeBookWorker(fixture, adapter)
  initial.pipeline.prepare("setup-whole", "grant-whole")
  await initial.worker.runNext()
  fixture.storage.close()
  fixture.storage = openStorage(fixture)
  // When
  const { analysis } = await completeWholeBook(fixture, adapter)
  // Then
  expect(analysis.status).toBe("successful")
  expect(adapter.requests).toHaveLength(4)
  const data = analysis.wholeBook
  if (!data?.synthesis) throw new TypeError("Missing maps and synthesis")
  const checked = new Set(
    data.verification.flatMap((check) => check.decisions.map((item) => item.id)),
  )
  expect(
    [...data.maps.flatMap(chapterFindings), ...synthesisFindings(data.synthesis)].every((item) =>
      checked.has(item.id),
    ),
  ).toBe(true)
  const verificationPayload = adapter.requests.at(-1)?.prompt ?? ""
  expect(verificationPayload).toContain("But its exception remains.")
})

it("does not expose a newly generated bank until its interpretations pass an original-passage check", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis, worker } = await completeWholeBook(fixture)
  queueQuestions(fixture.storage, "setup-whole", "grant-whole", analysis)
  // When
  const result = await worker.runNext()
  // Then
  expect(result.kind).toBe("provider")
  expect(fixture.storage.interviews.latest("study-1")).toBeNull()
  expect(
    fixture.storage.execution
      .listSetupJobs("setup-whole")
      .some((job) => job.id.startsWith("check-") && job.state === "queued"),
  ).toBe(true)
})
