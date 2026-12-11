import { contentDigest } from "@reading-studio/contracts"
import { liveStudyFixture } from "@reading-studio/storage/live-study-fixture"
import { afterEach, expect, it, vi } from "vitest"
import { recoverQuestionHandoffs } from "../src/production-handoffs.ts"
import { WorkerRuntime } from "../src/runtime.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
it("startup recovery never schedules work for historical grants in explicit fresh-target mode", () => {
  // Given
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic-not-a-live-credential")
  vi.stubGlobal("fetch", () => {
    throw new TypeError("Provider network forbidden")
  })
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  fixture.queue("old", 4)
  fixture.storage.execution.requestCancellation({ jobId: "old-0" })
  const exhausted = fixture.claim()
  fixture.reserve(exhausted)
  fixture.reserve(exhausted)
  expect(fixture.reserve(exhausted).kind).toBe("budget-exhausted")
  fixture.storage.execution.claimNextJob({
    token: "historical-stale",
    now: "2020-01-01T00:00:00Z",
    expiresAt: "2020-01-01T00:01:00Z",
  })
  const oldJobs = fixture.storage.execution.listSetupJobs("setup-old")
  expect(oldJobs.map((job) => job.state).sort()).toEqual([
    "cancelled",
    "paused",
    "queued",
    "running",
  ])
  const oldAttempts = fixture.storage.execution.listAttempts("old-1")
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  // When
  recoverQuestionHandoffs(fixture.storage, true)
  // Then
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(oldJobs)
  expect(fixture.storage.execution.listAttempts("old-1")).toEqual(oldAttempts)
})

it("the real runtime resolves only the fresh target while leaving historical queue state unchanged", async () => {
  // Given
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  fixture.queue("old", 1)
  const old = fixture.storage.execution.listSetupJobs("setup-old")
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  const resolved: string[] = []
  const worker = new WorkerRuntime({
    storage: fixture.storage,
    leaseDurationMs: 120000,
    clock: () => new Date("2026-01-01T00:00:01Z"),
    tokenFactory: () => "fresh-worker",
    attemptIdFactory: () => "unused",
    resolveStage: (job) => ({
      kind: "local",
      execute: () => {
        resolved.push(job.id)
        return contentDigest("synthetic result")
      },
    }),
  })
  // When
  const result = await worker.runNext()
  // Then
  expect(result.kind).toBe("completed")
  expect(resolved).toEqual(["live-0"])
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(old)
})
