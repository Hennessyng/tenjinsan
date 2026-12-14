import { analysisCacheKey, TransmissionAuthorization } from "@reading-studio/contracts"
import { wholeBookFeasibility } from "@reading-studio/generation"
import { afterEach, expect, it } from "vitest"
import { completeWholeBook, fixtureCapacity, wholeBookFixture } from "./whole-book-fixture.ts"

const fixtures: Awaited<ReturnType<typeof wholeBookFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})

it("does not reuse cached analysis after the processing version changes", async () => {
  // Given
  const fixture = await wholeBookFixture()
  fixtures.push(fixture)
  const { analysis, pipeline } = await completeWholeBook(fixture)
  const setup = fixture.storage.sources.getSetup("setup-whole")
  const grant = fixture.storage.sources.getGrant("grant-whole")
  if (!setup || !grant || !setup.analysis.processing) throw new TypeError("Missing synthetic setup")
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
  const fresh = fixture.storage.sources.appendGrant({
    ...grant,
    id: "new-grant",
    setupRevisionId: changed.id,
    destination: fixtureCapacity.destination,
  })
  const jobs = fixture.storage.execution.listOwnerJobs("owner-1")
  // When / Then
  expect(analysisCacheKey(changed.analysis)).not.toBe(analysis.cacheKey)
  expect(() => pipeline.prepare(changed.id, grant.id)).toThrow("job grant setup mismatch")
  expect(
    TransmissionAuthorization.safeParse({
      setup: changed,
      grant: fresh,
      installationId: grant.installationId,
      ownerId: grant.ownerId,
      categories: ["book-text", "derived-study-material"],
    }).success,
  ).toBe(true)
  expect(() => pipeline.prepare(changed.id, fresh.id)).toThrow("route-re-review-required")
  const normalization = fixture.storage.sources.getNormalization(
    changed.analysis.normalizationRevisionId,
  )
  if (!normalization) throw new TypeError("Missing synthetic normalization")
  const feasibility = await wholeBookFeasibility({
    setup: changed,
    normalization,
    capacity: fixtureCapacity,
    cap: 64,
    used: 0,
  })
  expect(feasibility).toMatchObject({
    kind: "limited",
    failure: { coverage: { reason: "unsupported-version", transmission: "not-sent" } },
  })
  expect(fixture.storage.execution.listOwnerJobs("owner-1")).toEqual(jobs)
  expect(fixture.storage.workflow.getAnalysis(analysis.id)).toEqual(analysis)
})
