import { afterEach, expect, it } from "vitest"
import { liveStudyFixture } from "./live-study-fixture.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
})
function given() {
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  return fixture
}

it("caps one explicitly configured fresh study at 20 reservations across jobs and restart", () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 11)
  const leases = Array.from({ length: 11 }, () => fixture.claim())
  for (const lease of leases.slice(0, 10)) {
    expect(fixture.reserve(lease).kind).toBe("prepared")
    expect(fixture.reserve(lease).kind).toBe("prepared")
    fixture.complete(lease)
  }
  const last = leases.at(-1)
  if (!last) throw new TypeError("Synthetic final lease missing")
  // When
  const overflow = fixture.reserve(last)
  const reopened = fixture.reopen(fixture.target)
  // Then
  expect(overflow.kind).toBe("budget-exhausted")
  expect(reopened.counts().attempts).toBe(20)
  expect(reopened.execution.getRun("live-10")?.reservedCalls).toBe(0)
  expect(
    reopened.execution.claimNextJob({
      token: "restart",
      now: "2026-01-01T00:00:02Z",
      expiresAt: "2026-01-01T01:00:00Z",
    }),
  ).toBeNull()
})

it("scoped claims leave older queued and expired-running jobs untouched", () => {
  // Given
  const fixture = given()
  fixture.queue("old", 2, 64)
  fixture.storage.execution.claimNextJob({
    token: "old-lease",
    now: "2020-01-01T00:00:00Z",
    expiresAt: "2020-01-01T00:01:00Z",
  })
  const old = fixture.storage.execution.listSetupJobs("setup-old")
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  // When
  const lease = fixture.claim()
  // Then
  expect(lease.jobId).toBe("live-0")
  expect(fixture.storage.execution.listSetupJobs("setup-old")).toEqual(old)
})

it("refuses arming a setup with prior grants/jobs instead of lowering its historical budget", () => {
  // Given
  const fixture = given()
  fixture.queue("live", 1, 64)
  const before = fixture.storage.execution.getRun("live-0")
  // When / Then
  expect(() => fixture.reopen(fixture.target)).toThrow()
  fixture.reopen()
  expect(fixture.storage.execution.getRun("live-0")).toEqual(before)
})

it("rejects a target/model/source mismatch and malformed explicit configuration before claiming", () => {
  // Given
  const fixture = given()
  // When / Then
  expect(() => fixture.reopen({ ...fixture.target, model: "other-model" })).toThrow()
  expect(() => fixture.reopen({ ...fixture.target, sourceHash: "b".repeat(64) })).toThrow()
  expect(() => fixture.reopen({ studyId: "study-live" })).toThrow()
})
