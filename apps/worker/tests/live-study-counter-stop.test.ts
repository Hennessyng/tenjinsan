import type { Job } from "@reading-studio/contracts"
import { ProviderRunner } from "@reading-studio/providers"
import { guardNow, liveStudyFixture } from "@reading-studio/storage/live-study-fixture"
import Database from "better-sqlite3"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { WorkerRuntime } from "../src/runtime.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  for (const fixture of fixtures.splice(0)) fixture.close()
})
it("signals an in-flight request and stops the scoped worker when the durable counter becomes unknown", async () => {
  // Given
  vi.useFakeTimers()
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  const started = Promise.withResolvers<void>()
  const completion = Promise.withResolvers<Job>()
  let requestSignal: AbortSignal | undefined
  let release: () => void = () => {
    throw new TypeError("Synthetic request has not started")
  }
  const runner = new ProviderRunner({
    storage: fixture.storage,
    ownerId: "owner-1",
    installationId: "installation-1",
    clock: () => new Date(guardNow),
    adapters: {},
  })
  vi.spyOn(runner, "execute").mockImplementation((job, request) => {
    requestSignal = request.signal
    const lease = { jobId: job.id, token: job.lease.token, fence: job.lease.fence, now: guardNow }
    const prepared = fixture.storage.execution.reserveAttempt({
      ...lease,
      attemptId: "in-flight",
      preparedAt: guardNow,
    })
    if (prepared.kind !== "prepared") throw new TypeError("Synthetic reservation missing")
    fixture.storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: prepared.attempt.id,
      dispatchedAt: guardNow,
    })
    release = () => completion.resolve(job)
    started.resolve()
    return completion.promise
  })
  const runtime = new WorkerRuntime({
    storage: fixture.storage,
    leaseDurationMs: 120000,
    clock: () => new Date(guardNow),
    tokenFactory: () => "counter-monitor",
    attemptIdFactory: () => "unused",
    resolveStage: () => ({
      kind: "structured",
      runner,
      request: {
        schema: z.strictObject({ value: z.string() }),
        instruction: "Synthetic in-flight boundary",
      },
    }),
  })
  const running = runtime.runNext()
  await started.promise
  // When
  const sqlite = new Database(fixture.options.databasePath)
  try {
    sqlite.prepare("UPDATE generation_runs SET reserved_calls=0 WHERE id='live-0'").run()
  } finally {
    sqlite.close()
  }
  await vi.advanceTimersByTimeAsync(100)
  release()
  // Then
  await expect(running).rejects.toThrow("counter-unknown")
  expect(requestSignal?.aborted).toBe(true)
  expect(fixture.storage.counts().attempts).toBe(1)
})
