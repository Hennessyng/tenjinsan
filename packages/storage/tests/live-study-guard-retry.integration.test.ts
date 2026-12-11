import { randomUUID } from "node:crypto"
import { afterEach, expect, it } from "vitest"
import { guardNow, liveStudyFixture } from "./live-study-fixture.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) fixture.close()
})
function given() {
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  return fixture
}

it("schema-repair and owner-approved retry reservations share the same 20-attempt ceiling", () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 20, 4)
  const leases = Array.from({ length: 20 }, () => fixture.claim())
  for (const lease of leases.slice(0, 17)) expect(fixture.reserve(lease).kind).toBe("prepared")
  const repairLease = leases[17]
  const blockedLease = leases[18]
  if (!repairLease || !blockedLease) throw new TypeError("Synthetic leases missing")
  for (const text of ["not-json", "{}"]) {
    const attempt = fixture.reserve(repairLease)
    if (attempt.kind !== "prepared") throw new TypeError("Synthetic receipt reservation missing")
    fixture.storage.execution.markAttemptDispatching({
      ...repairLease,
      attemptId: attempt.attempt.id,
      dispatchedAt: guardNow,
    })
    fixture.storage.execution.recordAttemptReceipt({
      ...repairLease,
      attemptId: attempt.attempt.id,
      receivedAt: guardNow,
      responseBody: new TextEncoder().encode(
        JSON.stringify({
          kind: "output",
          text,
          usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
        }),
      ),
      usage: { kind: "known", inputTokens: 1, outputTokens: 1 },
    })
  }
  fixture.storage.execution.failProviderJob({
    lease: repairLease,
    code: "synthetic-transient",
    retryable: true,
  })
  fixture.storage.execution.retryProviderJob(repairLease.jobId)
  // When
  const retryLease = fixture.claim()
  const final = fixture.reserve(retryLease)
  const overflow = fixture.reserve(blockedLease)
  // Then
  expect(retryLease.jobId).toBe(repairLease.jobId)
  expect(final.kind).toBe("prepared")
  expect(overflow.kind).toBe("budget-exhausted")
  expect(fixture.storage.execution.listAttempts(repairLease.jobId)).toHaveLength(3)
  expect(fixture.storage.counts().attempts).toBe(20)
  expect(fixture.storage.liveStudyGuard.used()).toBe(20)
})

it("a new authorization identifier cannot re-arm or reset the existing study", () => {
  // Given
  const fixture = given()
  fixture.reopen(fixture.target)
  fixture.queue("live", 1)
  expect(fixture.reserve(fixture.claim()).kind).toBe("prepared")
  // When / Then
  expect(() => fixture.reopen({ ...fixture.target, authorizationId: randomUUID() })).toThrow(
    "target-mismatch",
  )
  expect(fixture.storage.counts().attempts).toBe(1)
  expect(fixture.reopen(fixture.target).liveStudyGuard.used()).toBe(1)
})
