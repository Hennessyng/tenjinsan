import * as stages from "@reading-studio/generation/provider-stages"
import { LocalSubscriptionAdapter, ProviderAdapter } from "@reading-studio/providers"
import * as storageModule from "@reading-studio/storage"
import { liveStudyFixture } from "@reading-studio/storage/live-study-fixture"
import { afterEach, expect, it, vi } from "vitest"
import * as handoffs from "../src/production-handoffs.ts"
import { runProductionWorker } from "../src/production-runtime.ts"
import { historicalLesson } from "./live-study-production-fixture.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  for (const fixture of fixtures.splice(0)) fixture.close()
})
function given() {
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  vi.stubEnv("DATABASE_PATH", fixture.options.databasePath)
  vi.stubEnv("PRIVATE_DATA_ROOT", fixture.options.privateDataRoot)
  vi.stubEnv("SERVER_HOST", "127.0.0.1")
  vi.stubEnv("TRUST_PROXY", "0")
  vi.stubEnv("TRUSTED_ORIGINS", "http://127.0.0.1:8787")
  vi.stubEnv("STUDIO_PROVIDER_BASE_URL", undefined)
  vi.stubEnv("STUDIO_MATRIX_RENDER_FAILURE", undefined)
  vi.stubEnv("STUDIO_LIVE_STUDY_TARGET", JSON.stringify(fixture.target))
  vi.stubGlobal("fetch", () => {
    throw new TypeError("Provider network forbidden")
  })
  const dispatch = vi.spyOn(ProviderAdapter.prototype, "dispatch")
  const localDispatch = vi.spyOn(LocalSubscriptionAdapter.prototype, "dispatch")
  return { fixture, dispatch, localDispatch }
}

it("an aborted production startup skips historical grants and completed lessons", async () => {
  // Given
  const { fixture, dispatch, localDispatch } = given()
  historicalLesson(fixture)
  fixture.reopen(fixture.target)
  const before = fixture.storage.counts()
  const oldJobs = fixture.storage.execution.listSetupJobs("setup-old")
  expect(fixture.storage.execution.listCompletedLessonJobs()).toHaveLength(1)
  const advance = vi.spyOn(stages, "advanceLessonStage")
  // When
  await runProductionWorker(AbortSignal.abort())
  // Then
  expect(advance).not.toHaveBeenCalled()
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(oldJobs)
  expect(fixture.storage.counts()).toEqual(before)
  expect(dispatch).not.toHaveBeenCalled()
  expect(localDispatch).not.toHaveBeenCalled()
})

it("an exhausted production startup returns before recovery or output selection", async () => {
  // Given
  const { fixture, dispatch, localDispatch } = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 10)
  const leases = Array.from({ length: 10 }, () => fixture.claim())
  for (const lease of leases) {
    expect(fixture.reserve(lease).kind).toBe("prepared")
    expect(fixture.reserve(lease).kind).toBe("prepared")
  }
  const recover = vi.spyOn(handoffs, "recoverQuestionHandoffs")
  const open = storageModule.openStorage
  const outputSelection = vi.fn(() => null)
  vi.spyOn(storageModule, "openStorage").mockImplementation((input) => {
    const storage = open(input)
    vi.spyOn(storage.publicationOutputs, "nextQueued").mockImplementation(outputSelection)
    return storage
  })
  const before = fixture.storage.counts()
  // When
  await runProductionWorker(AbortSignal.abort())
  // Then
  expect(recover).not.toHaveBeenCalled()
  expect(outputSelection).not.toHaveBeenCalled()
  expect(fixture.storage.counts()).toEqual(before)
  expect(dispatch).not.toHaveBeenCalled()
  expect(localDispatch).not.toHaveBeenCalled()
})

it("the production idle tick selects outputs only for the fresh study and logs sanitized scoped mode", async () => {
  // Given
  const { fixture, dispatch, localDispatch } = given()
  fixture.queue("old", 1)
  fixture.reopen(fixture.target)
  const oldJobs = fixture.storage.execution.listSetupJobs("setup-old")
  const controller = new AbortController()
  const open = storageModule.openStorage
  const selected: (string | undefined)[] = []
  vi.spyOn(storageModule, "openStorage").mockImplementation((input) => {
    const storage = open(input)
    const next = storage.publicationOutputs.nextQueued.bind(storage.publicationOutputs)
    vi.spyOn(storage.publicationOutputs, "nextQueued").mockImplementation((studyId) => {
      selected.push(studyId)
      const result = next(studyId)
      controller.abort()
      return result
    })
    return storage
  })
  const info = vi.spyOn(console, "info").mockImplementation(() => undefined)
  // When
  await runProductionWorker(controller.signal)
  // Then
  expect(selected).toEqual([fixture.target.studyId])
  expect(info.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
    { event: "live-study-scoped", pid: process.pid, attemptLimit: 20, reservedAttempts: 0 },
  ])
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(oldJobs)
  expect(fixture.storage.counts().attempts).toBe(0)
  expect(dispatch).not.toHaveBeenCalled()
  expect(localDispatch).not.toHaveBeenCalled()
})

it.each([
  ["SERVER_HOST", "0.0.0.0"],
  ["SERVER_HOST", undefined],
  ["TRUST_PROXY", "1"],
  ["TRUSTED_ORIGINS", "https://studio.example"],
  ["TRUSTED_ORIGINS", undefined],
  ["STUDIO_PROVIDER_BASE_URL", "http://127.0.0.1:9"],
] as const)(
  "refuses production target mode with %s=%s before opening storage",
  async (key, value) => {
    // Given
    const { fixture, dispatch, localDispatch } = given()
    vi.stubEnv(key, value)
    const open = vi.spyOn(storageModule, "openStorage")
    const before = fixture.storage.counts()
    // When / Then
    await expect(runProductionWorker(AbortSignal.abort())).rejects.toThrow("target-mismatch")
    expect(open).not.toHaveBeenCalled()
    expect(fixture.storage.counts()).toEqual(before)
    expect(dispatch).not.toHaveBeenCalled()
    expect(localDispatch).not.toHaveBeenCalled()
  },
)
