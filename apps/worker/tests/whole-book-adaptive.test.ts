import { StudySetupRevision } from "@reading-studio/contracts"
import { bookMapRequest, storedBookPlan, wholeBookFeasibility } from "@reading-studio/generation"
import {
  legacyLocalReservationBytes as localRequestBytes,
  requestFitsCapacity,
} from "@reading-studio/providers"
import { openStorage } from "@reading-studio/storage"
import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import {
  completeWholeBook,
  fixtureCapacity,
  WholeBookAdapter,
  wholeBookFixture,
  wholeBookWorker,
} from "./whole-book-fixture.ts"

const fixtures: Awaited<ReturnType<typeof wholeBookFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})

it("completes a multi-part managed plan after reopen without replay at the unchanged 32 KB fixture bound", async () => {
  const fixture = await wholeBookFixture(
    "A synthetic argument and its qualification. ".repeat(1000),
  )
  fixtures.push(fixture)
  const setup = fixture.storage.sources.getSetup("setup-whole")
  const parts = setup?.analysis.processing?.plan
  if (!parts) throw new TypeError("Missing approved adaptive plan")
  expect(parts.length).toBeGreaterThan(1)
  const adapter = new WholeBookAdapter()
  const initial = wholeBookWorker(fixture, adapter)
  initial.pipeline.prepare("setup-whole", "grant-whole")
  await initial.worker.runNext()
  expect(adapter.requests).toHaveLength(1)
  fixture.storage.close()
  fixture.storage = openStorage(fixture)
  const { analysis } = await completeWholeBook(fixture, adapter)
  expect(analysis.status).toBe("successful")
  expect(analysis.wholeBook?.phase).toBe("complete")
  expect(analysis.wholeBook?.parts.map((part) => part.ranges)).toEqual(
    parts.map((part) => part.ranges),
  )
  expect(adapter.requests).toHaveLength(parts.length * 2 + 2)
})

it.each(["bytes", "tokens"] as const)(
  "re-packs mixed Unicode against the verified %s limit instead of refusing fixed windows",
  async (limit) => {
    // Given
    const text = '日本🧭語\\"'.repeat(900)
    const fixture = await wholeBookFixture(text)
    fixtures.push(fixture)
    const original = fixture.storage.sources.getSetup("setup-whole")
    const normalization = fixture.storage.sources.getNormalization("normalization-1")
    if (!original || !normalization) throw new TypeError("Missing fixture")
    const capacity = {
      ...fixtureCapacity,
      id: `synthetic-adaptive-${limit}`,
      maxRequestBytes: limit === "bytes" ? 12_000 : 32_000,
      contextTokens: limit === "tokens" ? 16_000 : fixtureCapacity.contextTokens,
    }
    const setup = StudySetupRevision.parse({
      ...original,
      analysis: {
        ...original.analysis,
        processing: { ...original.analysis.processing, capacityId: capacity.id, plan: undefined },
      },
    })
    // When
    const result = await wholeBookFeasibility({ setup, normalization, capacity, cap: 64, used: 0 })
    // Then
    expect(result.kind).toBe("ready")
    if (result.kind !== "ready")
      throw new TypeError(`Unexpected refusal: ${result.failure.coverage.reason}`)
    expect(result.windows.length).toBeGreaterThan(1)
    const source = result.windows
      .flatMap((window) => window.ranges ?? [window])
      .filter((range) => range.blockId === "block-1")
    expect(source.map((range) => range.text).join("")).toBe(text)
    let cursor = 0
    for (const window of result.windows) {
      const request = bookMapRequest(setup, normalization, window)
      expect(
        requestFitsCapacity(request, localRequestBytes("chatgpt-subscription", request), capacity),
      ).toBe(true)
    }
    for (const range of source) {
      expect(range.start).toBe(cursor)
      expect(range.text).toBe(text.slice(range.start, range.end))
      expect(range.text.isWellFormed()).toBe(true)
      cursor = range.end
    }
    expect(cursor).toBe(text.length)
    expect(fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
    expect(fixture.storage.sources.getSetup(original.id)).toEqual(original)
  },
)

it.each(["minimum", "allowance"] as const)(
  "refuses only the %s bound without sending or truncating the unsent inventory",
  async (bound) => {
    // Given
    const fixture = await wholeBookFixture("日本🧭".repeat(2000))
    fixtures.push(fixture)
    const original = fixture.storage.sources.getSetup("setup-whole")
    const normalization = fixture.storage.sources.getNormalization("normalization-1")
    if (!original || !normalization) throw new TypeError("Missing fixture")
    const capacity = {
      ...fixtureCapacity,
      id: `synthetic-adaptive-${bound}`,
      maxRequestBytes: bound === "minimum" ? 1 : 12_000,
    }
    const setup = StudySetupRevision.parse({
      ...original,
      analysis: {
        ...original.analysis,
        processing: { ...original.analysis.processing, capacityId: capacity.id, plan: undefined },
      },
    })
    // When
    const result = await wholeBookFeasibility({
      setup,
      normalization,
      capacity,
      cap: bound === "allowance" ? 20 : 64,
      used: 0,
    })
    // Then
    expect(result.kind).toBe("limited")
    if (result.kind === "limited") {
      expect(result.failure.coverage.reason).toBe(
        bound === "minimum" ? "capacity-limit" : "attempt-budget-limit",
      )
      expect(
        result.failure.coverage.unsentRanges.reduce(
          (sum, range) => sum + range.end - range.start,
          0,
        ),
      ).toBe(
        normalization.resources
          .flatMap((resource) => (resource.status === "included" ? resource.blocks : []))
          .reduce((sum, block) => sum + block.text.length, 0),
      )
    }
    expect(fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
  },
)

it("persists exact adaptive ranges and resumes completed parts without replay, refusing downstream overflow", async () => {
  // Given
  const fixture = await wholeBookFixture("A synthetic argument and its qualification. ".repeat(650))
  fixtures.push(fixture)
  const original = fixture.storage.sources.getSetup("setup-whole")
  const grant = fixture.storage.sources.getGrant("grant-whole")
  const normalization = fixture.storage.sources.getNormalization("normalization-1")
  if (!original || !grant || !normalization) throw new TypeError("Missing fixture")
  const capacity = { ...fixtureCapacity, id: "synthetic-adaptive-resume", maxRequestBytes: 12_000 }
  let setup = StudySetupRevision.parse({
    ...original,
    id: "setup-adaptive",
    analysis: {
      ...original.analysis,
      processing: { ...original.analysis.processing, capacityId: capacity.id, plan: undefined },
    },
  })
  const planned = await wholeBookFeasibility({ setup, normalization, capacity, cap: 64, used: 0 })
  if (planned.kind !== "ready") throw new TypeError("Expected adaptive plan")
  setup = StudySetupRevision.parse({
    ...setup,
    analysis: {
      ...setup.analysis,
      processing: { ...setup.analysis.processing, plan: storedBookPlan(planned.windows) },
    },
  })
  fixture.storage.sources.appendSetup({ record: setup, parentRevisionId: original.id })
  fixture.storage.sources.appendGrant({ ...grant, id: "grant-adaptive", setupRevisionId: setup.id })
  const adapter = new WholeBookAdapter()
  const first = wholeBookWorker(fixture, adapter, capacity)
  const initial = first.pipeline.prepare(setup.id, "grant-adaptive")
  const firstJob = fixture.storage.execution.getJob(initial.wholeBook?.parts[0]?.id)
  const firstWindow = planned.windows[0]
  if (!firstJob || !firstWindow) throw new TypeError("Missing first adaptive request")
  const stage = first.pipeline.stage(firstJob)
  expect(stage.wireSchema ?? z.toJSONSchema(stage.schema, { reused: "ref" })).toEqual(
    bookMapRequest(setup, normalization, firstWindow).schema,
  )
  await first.worker.runNext()
  fixture.storage.close()
  fixture.storage = openStorage(fixture)
  // When
  const resumed = wholeBookWorker(fixture, adapter, capacity)
  let analysis = resumed.pipeline.prepare(setup.id, "grant-adaptive")
  for (let step = 0; step < 64 && (await resumed.worker.runNext()).kind !== "idle"; step++)
    analysis = resumed.pipeline.prepare(setup.id, "grant-adaptive")
  // Then
  expect(analysis.status).toBe("partial")
  expect(analysis.wholeBook?.phase).toBe("blocked")
  expect(fixture.storage.workflow.findSuccessfulAnalysis(analysis.cacheKey)).toBeNull()
  expect(analysis.wholeBook?.preprocessingVersion).toBe("packed-capacity-3")
  expect(analysis.wholeBook?.parts.map((part) => part.ranges)).toEqual(
    setup.analysis.processing?.plan?.map((part) => part.ranges),
  )
  expect(adapter.requests).toHaveLength(planned.windows.length)
  expect(
    adapter.requests.every((request) => !request.prompt.includes('"kind":"book-synthesis"')),
  ).toBe(true)
  const refused = fixture.storage.execution
    .listSetupJobs(setup.id)
    .find((job) => job.state === "failed")
  expect(refused).toMatchObject({
    state: "failed",
    error: { code: "capacity-limit", retryable: false },
  })
  if (!refused) throw new TypeError("Missing downstream capacity refusal")
  expect(fixture.storage.execution.listAttempts(refused.runId)).toEqual([])
  expect(fixture.storage.interviews.latest("study-1")).toBeNull()
})
