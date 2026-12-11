import { once } from "node:events"
import { Worker } from "node:worker_threads"
import Database from "better-sqlite3"
import { afterEach, expect, it } from "vitest"
import { guardNow, liveStudyFixture } from "./live-study-fixture.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
const workers: Worker[] = []
afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.terminate()))
  for (const fixture of fixtures.splice(0)) fixture.close()
})
function given() {
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  return fixture
}

it("simultaneous independent SQLite connections cannot reserve attempt 21", async () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 21)
  const leases = Array.from({ length: 21 }, () => fixture.claim())
  for (const lease of leases.slice(0, 19)) expect(fixture.reserve(lease).kind).toBe("prepared")
  const contenders = leases.slice(19).map(
    (lease, index) =>
      new Worker(new URL("./live-study-reservation.worker.ts", import.meta.url), {
        execArgv: ["--experimental-transform-types"],
        workerData: {
          options: fixture.options,
          target: fixture.target,
          lease,
          attemptId: `concurrent-${index}`,
        },
      }),
  )
  workers.push(...contenders)
  await Promise.all(contenders.map((worker) => once(worker, "message")))
  const exits = contenders.map((worker) => once(worker, "exit"))
  const results = contenders.map((worker) => once(worker, "message"))
  // When
  for (const worker of contenders) worker.postMessage("reserve")
  const outcomes = await Promise.all(results)
  await Promise.all(exits)
  // Then
  expect(outcomes.flat().sort()).toEqual(["budget-exhausted", "prepared"])
  expect(fixture.storage.counts().attempts).toBe(20)
  expect(fixture.reopen(fixture.target).liveStudyGuard.used()).toBe(20)
})

it("an unscoped worker cannot claim the guarded target and retains the old allowance", () => {
  // Given
  const fixture = given()
  fixture.queue("old", 1, 64)
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  fixture.reopen()
  // When
  const lease = fixture.claim()
  for (let index = 0; index < 64; index++) expect(fixture.reserve(lease).kind).toBe("prepared")
  expect(fixture.reserve(lease).kind).toBe("budget-exhausted")
  // Then
  expect(lease.jobId).toBe("old-0")
  expect(fixture.storage.execution.getRun("old-0")?.reservedCalls).toBe(64)
  expect(
    fixture.storage.execution.claimNextJob({
      token: "unscoped",
      now: guardNow,
      expiresAt: "2026-01-01T01:00:00Z",
    }),
  ).toBeNull()
  expect(fixture.storage.execution.getJob("live-0")?.state).toBe("queued")
})

it.each(["run-counter", "attempt-counter"])(
  "an inconsistent %s stops before claim or another reservation",
  (counter) => {
    // Given
    const fixture = given()
    fixture.reopen(fixture.target)
    fixture.queue("live", 2)
    const first = fixture.claim()
    const second = fixture.claim()
    expect(fixture.reserve(first).kind).toBe("prepared")
    const sqlite = new Database(fixture.options.databasePath)
    try {
      sqlite
        .prepare(
          counter === "run-counter"
            ? "UPDATE generation_runs SET reserved_calls=0 WHERE id='live-0'"
            : "UPDATE external_attempts SET record_json=json_set(record_json,'$.reservation',99)",
        )
        .run()
    } finally {
      sqlite.close()
    }
    const before = fixture.storage.execution.getJob(second.jobId)
    // When / Then
    expect(() => fixture.reserve(second)).toThrow("counter-unknown")
    expect(() =>
      fixture.storage.execution.claimNextJob({
        token: "unknown-counter",
        now: guardNow,
        expiresAt: "2026-01-01T01:00:00Z",
      }),
    ).toThrow("counter-unknown")
    expect(fixture.storage.counts().attempts).toBe(1)
    expect(fixture.storage.execution.getJob(second.jobId)).toEqual(before)
  },
)

it("an unknown provider outcome stops all remaining target jobs without resend or reset", () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 2)
  const first = fixture.claim()
  const second = fixture.claim()
  const attempt = fixture.reserve(first)
  if (attempt.kind !== "prepared") throw new TypeError("Synthetic attempt missing")
  fixture.storage.execution.markAttemptDispatching({
    ...first,
    attemptId: attempt.attempt.id,
    dispatchedAt: guardNow,
  })
  fixture.storage.execution.pauseUnknownProviderJob(first)
  // When / Then
  expect(() => fixture.reserve(second)).toThrow("outcome-unknown")
  expect(() =>
    fixture.storage.execution.claimNextJob({
      token: "unknown-outcome",
      now: guardNow,
      expiresAt: "2026-01-01T01:00:00Z",
    }),
  ).toThrow("outcome-unknown")
  expect(fixture.storage.counts().attempts).toBe(1)
  expect(fixture.storage.execution.getJob(first.jobId)).toMatchObject({
    state: "paused",
    reason: "outcome_unknown",
  })
})

it("loss of job/attempt counters cannot silently restore spent authorization", () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  expect(fixture.reserve(fixture.claim()).kind).toBe("prepared")
  const sqlite = new Database(fixture.options.databasePath)
  try {
    sqlite.transaction(() => {
      sqlite.prepare("DELETE FROM external_attempts").run()
      sqlite.prepare("DELETE FROM jobs").run()
      sqlite.prepare("DELETE FROM generation_runs").run()
    })()
  } finally {
    sqlite.close()
  }
  // When / Then
  expect(() => fixture.storage.liveStudyGuard.used()).toThrow("counter-unknown")
})
