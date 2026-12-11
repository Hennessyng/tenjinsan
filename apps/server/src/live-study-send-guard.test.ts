import type { Storage } from "@reading-studio/storage"
import { liveStudyFixture } from "@reading-studio/storage/live-study-fixture"
import { afterEach, expect, it, vi } from "vitest"
import { createApp } from "./app.ts"

const fixtures: ReturnType<typeof liveStudyFixture>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const fixture of fixtures.splice(0)) fixture.close()
  vi.unstubAllGlobals()
})
function appFor(storage: Storage, scheduled: () => void) {
  return createApp({
    serverHost: "127.0.0.1",
    libraryOwnerId: "owner-1",
    sources: storage.sources,
    reviewStorage: storage,
    interviews: storage.interviews,
    providerAvailable: () => true,
    onSetupSend: scheduled,
    security: {
      apiBodyBytes: 1_048_576,
      loginBodyBytes: 16_384,
      loginRateLimit: { attempts: 5, windowMs: 60_000 },
      uploadBodyBytes: 52_428_800,
      trustedOrigins: ["http://127.0.0.1:8787"],
      trustProxy: false,
    },
  })
}
it("explicit target mode refuses a different setup before consent or scheduling side effects", async () => {
  // Given
  vi.stubGlobal("fetch", () => {
    throw new TypeError("Provider network forbidden")
  })
  const fixture = liveStudyFixture()
  fixtures.push(fixture)
  const storage = fixture.reopen(fixture.target)
  const scheduled = vi.fn()
  const app = appFor(storage, scheduled)
  const before = storage.counts()
  // When
  const response = await app.request(
    "http://127.0.0.1:8787/api/study-setup/normalization-old/setup-old",
    {
      method: "POST",
      headers: { origin: "http://127.0.0.1:8787", "content-type": "application/json" },
      body: JSON.stringify({ decision: "send" }),
    },
  )
  // Then
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({
    error: "route-re-review-required",
    transmission: "not-sent",
  })
  expect(storage.counts()).toEqual(before)
  expect(scheduled).not.toHaveBeenCalled()
  expect(storage.sources.getGrant("grant-setup-old")).toBeNull()
})

it.each([
  { scenario: "unscoped", error: "unauthorized" },
  { scenario: "exhausted", error: "input-limit" },
  { scenario: "unknown", error: "outcome-unknown" },
] as const)("refuses fresh Send in $scenario mode before refresh or scheduling", async (test) => {
  // Given
  const fixture = liveStudyFixture(false, true)
  fixtures.push(fixture)
  fixture.reopen(fixture.target)
  switch (test.scenario) {
    case "unscoped":
      fixture.reopen()
      break
    case "exhausted": {
      fixture.queue("live", 10)
      const leases = Array.from({ length: 10 }, () => fixture.claim())
      for (const lease of leases) {
        fixture.reserve(lease)
        fixture.reserve(lease)
      }
      break
    }
    case "unknown": {
      fixture.queue("live", 1)
      const lease = fixture.claim()
      const prepared = fixture.reserve(lease)
      if (prepared.kind !== "prepared") throw new TypeError("Synthetic reservation missing")
      fixture.storage.execution.markAttemptDispatching({
        ...lease,
        attemptId: prepared.attempt.id,
        dispatchedAt: lease.now,
      })
      fixture.storage.execution.pauseUnknownProviderJob(lease)
      break
    }
    default:
      throw new TypeError(`Unknown scenario: ${test satisfies never}`)
  }
  const { storage } = fixture
  const refresh = vi
    .spyOn(storage.subscriptionLogin, "refresh")
    .mockRejectedValue(new TypeError("Provider discovery forbidden"))
  const scheduled = vi.fn()
  const app = appFor(storage, scheduled)
  const before = storage.counts()
  const jobs = storage.execution.listSetupJobs("setup-live")
  // When
  const response = await app.request(
    "http://127.0.0.1:8787/api/study-setup/normalization-1/setup-live",
    {
      method: "POST",
      headers: { origin: "http://127.0.0.1:8787", "content-type": "application/json" },
      body: JSON.stringify({ decision: "send" }),
    },
  )
  // Then
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: test.error, transmission: "not-sent" })
  expect(storage.counts()).toEqual(before)
  expect(storage.execution.listSetupJobs("setup-live")).toEqual(jobs)
  expect(refresh).not.toHaveBeenCalled()
  expect(scheduled).not.toHaveBeenCalled()
})
