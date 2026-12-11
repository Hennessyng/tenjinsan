import { afterEach, expect, it } from "vitest"
import { guardNow, liveStudyFixture } from "./live-study-fixture.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
})
function given() {
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  fixture.queue("old", 1)
  fixture.reopen(fixture.target)
  fixture.queue("live", 2)
  return fixture
}

it("a superseded target stops reservations and cannot be re-armed on restart", () => {
  // Given
  const fixture = given()
  const lease = fixture.claim()
  const setup = fixture.storage.sources.getSetup("setup-live")
  if (!setup) throw new TypeError("Synthetic setup missing")
  fixture.storage.sources.appendSetup({
    record: { ...setup, id: "setup-replaced" },
    parentRevisionId: setup.id,
  })
  const before = fixture.storage.counts()
  const old = fixture.storage.execution.listSetupJobs("setup-old")
  // When / Then
  expect(() => fixture.reserve(lease)).toThrow("target-mismatch")
  expect(() => fixture.reopen(fixture.target)).toThrow("target-mismatch")
  expect(fixture.storage.counts()).toEqual(before)
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(old)
})

it("an expired lease cannot reserve or dispatch against the fresh target", () => {
  // Given
  const fixture = given()
  const lease = fixture.claim()
  const prepared = fixture.reserve(lease)
  if (prepared.kind !== "prepared") throw new TypeError("Synthetic reservation missing")
  const expired = { ...lease, now: "2026-01-01T01:00:00.000Z" }
  const before = fixture.storage.execution.getJob(lease.jobId)
  // When / Then
  expect(() => fixture.reserve(expired)).toThrow("lease")
  expect(() =>
    fixture.storage.execution.markAttemptDispatching({
      ...expired,
      attemptId: prepared.attempt.id,
      dispatchedAt: expired.now,
    }),
  ).toThrow("lease")
  expect(fixture.storage.execution.getJob(lease.jobId)).toEqual(before)
  expect(fixture.storage.execution.getAttempt(prepared.attempt.id)?.state).toBe("prepared")
  expect(fixture.storage.liveStudyGuard.used()).toBe(1)
})

it("cancellation rejects dispatch without refunding the reserved application attempt", () => {
  // Given
  const fixture = given()
  const lease = fixture.claim()
  const prepared = fixture.reserve(lease)
  if (prepared.kind !== "prepared") throw new TypeError("Synthetic reservation missing")
  fixture.storage.execution.requestCancellation({ jobId: lease.jobId })
  // When / Then
  expect(() =>
    fixture.storage.execution.markAttemptDispatching({
      ...lease,
      attemptId: prepared.attempt.id,
      dispatchedAt: guardNow,
    }),
  ).toThrow()
  expect(fixture.storage.execution.getAttempt(prepared.attempt.id)?.state).toBe("prepared")
  expect(fixture.reopen(fixture.target).liveStudyGuard.used()).toBe(1)
})

it("restart fences an expired dispatched attempt as unknown before claiming a sibling", () => {
  // Given
  const fixture = given()
  const lease = fixture.claim()
  const prepared = fixture.reserve(lease)
  if (prepared.kind !== "prepared") throw new TypeError("Synthetic reservation missing")
  fixture.storage.execution.markAttemptDispatching({
    ...lease,
    attemptId: prepared.attempt.id,
    dispatchedAt: guardNow,
  })
  const old = fixture.storage.execution.listSetupJobs("setup-old")
  fixture.reopen(fixture.target)
  const next = () =>
    fixture.storage.execution.claimNextJob({
      token: "restarted-worker",
      now: "2026-01-01T01:00:00.000Z",
      expiresAt: "2026-01-01T02:00:00.000Z",
    })
  // When
  const result = next()
  // Then
  expect(result).toBeNull()
  expect(() => next()).toThrow("outcome-unknown")
  expect(fixture.storage.execution.getJob("live-0")).toMatchObject({
    state: "paused",
    reason: "outcome_unknown",
  })
  expect(fixture.storage.execution.getJob("live-1")?.state).toBe("queued")
  expect(fixture.storage.execution.listAttempts("live-0")).toHaveLength(1)
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(old)
})
