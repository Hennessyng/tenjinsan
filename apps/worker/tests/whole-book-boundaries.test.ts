import {
  AnalysisRevision,
  analysisCacheKey,
  bookMapProjection,
  chapterFindings,
  contentDigest,
} from "@reading-studio/contracts"
import { BookMapPipeline } from "@reading-studio/generation"
import { createApp } from "@reading-studio/server/app"
import { afterEach, expect, it } from "vitest"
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

it("refuses an injected definition rather than silently ignoring it for the compiled whole-book version", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const pipeline = new BookMapPipeline(
    {
      storage: fixture.storage,
      ownerId: "owner-1",
      installationId: "installation-1",
      capacity: fixtureCapacity,
      localSubscriptions: true,
    },
    {
      promptVersion: "whole-book-2",
      schemaVersion: "whole-book-2",
      instruction: "An unversioned changed instruction",
    },
  )
  // When / Then
  expect(() => pipeline.prepare("setup-whole", "grant-whole")).toThrow("unsupported-version")
  expect(fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
})

it("uses complete maps without dropping them when the entire original cannot accompany synthesis", async () => {
  // Given
  const fixture = await wholeBookFixture("日".repeat(1500), 10)
  fixtures.push(fixture)
  // When
  const { analysis, adapter } = await completeWholeBook(fixture)
  // Then
  expect(analysis.status).toBe("successful")
  expect(analysis.wholeBook?.synthesis?.strategy).toBe("complete-maps")
  const synthesis = adapter.requests.find((request) =>
    request.prompt.includes('"kind":"book-synthesis"'),
  )
  if (!synthesis) throw new TypeError("Missing synthesis request")
  const payload: unknown = JSON.parse(
    synthesis.prompt.slice(synthesis.prompt.lastIndexOf("\n") + 1),
  )
  expect(payload).toEqual([
    expect.objectContaining({
      maps: expect.arrayContaining([...(analysis.wholeBook?.maps ?? [])]),
    }),
  ])
})

it.each(["book-synthesis", "original-verification"])(
  "refuses %s token overflow rather than dropping evidence or reporting success",
  async (kind) => {
    // Given
    const fixture = await wholeBookFixture()
    fixtures.push(fixture)
    const run = wholeBookWorker(fixture, new WholeBookAdapter(), {
      ...fixtureCapacity,
      countInputTokens: (request) => (request.prompt.includes(`"kind":"${kind}"`) ? 100_000 : 1000),
    })
    let analysis = run.pipeline.prepare("setup-whole", "grant-whole")
    // When
    for (let step = 0; step < 12 && (await run.worker.runNext()).kind !== "idle"; step++)
      analysis = run.pipeline.prepare("setup-whole", "grant-whole")
    // Then
    expect(analysis.status).toBe("partial")
    expect(analysis.wholeBook?.phase).toBe("blocked")
    expect(fixture.storage.execution.listSetupJobs("setup-whole")).toContainEqual(
      expect.objectContaining({
        state: "failed",
        error: expect.objectContaining({ code: "capacity-limit" }),
      }),
    )
    expect(fixture.storage.interviews.latest("study-1")).toBeNull()
  },
)

it("checks current consent before reusing an exact successful cached analysis", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis, pipeline, adapter } = await completeWholeBook(fixture)
  const setup = fixture.storage.sources.getSetup("setup-whole")
  if (!setup) throw new TypeError("Missing setup")
  fixture.storage.sources.appendSetup({
    record: { ...setup, id: "changed-setup" },
    parentRevisionId: setup.id,
  })
  // When / Then
  expect(() => pipeline.prepare("setup-whole", "grant-whole")).toThrow("unauthorized")
  expect(fixture.storage.workflow.getAnalysis(analysis.id)).toEqual(analysis)
  expect(adapter.requests).toHaveLength(4)
})

it("does not reuse processing inputs with changed synthesis or preprocessing versions", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis, pipeline } = await completeWholeBook(fixture)
  const setup = fixture.storage.sources.getSetup("setup-whole")
  const grant = fixture.storage.sources.getGrant("grant-whole")
  if (!setup || !grant || !setup.analysis.processing) throw new TypeError("Missing setup")
  const changed = fixture.storage.sources.appendSetup({
    record: {
      ...setup,
      id: "new-version",
      analysis: {
        ...setup.analysis,
        processing: { ...setup.analysis.processing, synthesisVersion: "unsupported-synthesis" },
      },
    },
    parentRevisionId: setup.id,
  })
  fixture.storage.sources.appendGrant({ ...grant, id: "new-grant", setupRevisionId: changed.id })
  // When / Then
  expect(analysisCacheKey(changed.analysis)).not.toBe(analysis.cacheKey)
  const jobs = fixture.storage.execution.listOwnerJobs("owner-1")
  expect(() => pipeline.prepare(changed.id, "new-grant")).toThrow("route-re-review-required")
  expect(fixture.storage.execution.listOwnerJobs("owner-1")).toEqual(jobs)
  expect(fixture.storage.workflow.getAnalysis(analysis.id)).toEqual(analysis)
})

it("rejects fabricated original fragments hidden only inside rich chapter maps", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis } = await completeWholeBook(fixture)
  const data = analysis.wholeBook
  if (!data) throw new TypeError("Missing preparation")
  const maps = data.maps.map((map) => ({
    ...map,
    summary: {
      ...map.summary,
      sources: map.summary.sources.map((span) => ({
        ...span,
        originalFragment: "Fabricated original",
      })),
    },
  }))
  const forged = {
    ...data,
    maps,
    verification: data.verification.map((check, index) => {
      const map = maps[index]
      return map
        ? { ...check, targetHash: contentDigest(JSON.stringify(chapterFindings(map))) }
        : check
    }),
  }
  // When / Then
  expect(() =>
    fixture.storage.workflow.appendAnalysis({
      record: {
        ...analysis,
        id: `map-${contentDigest("forged-rich-map")}`,
        ...bookMapProjection(forged),
        wholeBook: forged,
      },
      parentRevisionId: null,
    }),
  ).toThrow()
})

it("rejects a successful map whose semantic verdicts do not bind the exact interpretations", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis } = await completeWholeBook(fixture)
  const data = analysis.wholeBook
  if (!data) throw new TypeError("Missing preparation")
  // When
  const result = AnalysisRevision.safeParse({
    ...analysis,
    wholeBook: {
      ...data,
      verification: data.verification.map((check) => ({
        ...check,
        targetHash: "another-target",
        decisions: [],
      })),
    },
  })
  // Then
  expect(result.success).toBe(false)
})

it("shows semantic attention separately from a completed provider call", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  await completeWholeBook(fixture, new WholeBookAdapter("overstated"))
  // When
  const app = createApp({
    reviewStorage: fixture.storage,
    sources: fixture.storage.sources,
    libraryOwnerId: "owner-1",
    security: {
      trustedOrigins: ["http://127.0.0.1:8787"],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
  const response = await app.request("http://127.0.0.1:8787/api/study-jobs")
  // Then
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    jobs: expect.arrayContaining([
      expect.objectContaining({
        state: "completed",
        semanticSupport: "attention",
        processingStep: "original-verification",
      }),
    ]),
  })
})
