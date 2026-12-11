import type { VerifiedRouteCapacity } from "@reading-studio/providers"
import { createApp } from "@reading-studio/server/app"
import { afterEach, expect, it } from "vitest"
import { bookFixtureAuthority, bookFixtureTurns } from "./book-map-route-fixture.ts"
import { batchRuntimeFixture } from "./whole-book-batch-runtime-fixture.ts"

const fixtures: Awaited<ReturnType<typeof batchRuntimeFixture>>[] = []
afterEach(async () => {
  for (const item of fixtures.splice(0)) await item.fixture.close()
})
function setupApp(
  item: Awaited<ReturnType<typeof batchRuntimeFixture>>,
  capacity?: VerifiedRouteCapacity,
) {
  return createApp({
    serverHost: "127.0.0.1",
    reviewStorage: item.fixture.storage,
    sources: item.fixture.storage.sources,
    libraryOwnerId: "owner-1",
    ...(capacity ? { bookMapCapacity: capacity } : {}),
    security: {
      trustedOrigins: ["http://127.0.0.1:8787"],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
}

it("exposes the full reserved job/attempt maximum and unknown-output refusal limits before v4 consent", async () => {
  // Given
  const item = await batchRuntimeFixture(4, false)
  fixtures.push(item)
  const app = setupApp(item, item.execution.capacity)
  // When
  const response = await app.request(
    `http://127.0.0.1:8787/api/study-setup/${item.execution.normalization.id}/${item.setup.id}`,
  )
  const result: unknown = await response.json()
  // Then
  expect(response.status).toBe(200)
  expect(result).toMatchObject({
    preparation: {
      state: "ready",
      batchedMaximum: {
        reserveId: item.reserve.id,
        maxFindingBatches: 4,
        maxVerificationJobs: 14,
        maxAnalysisJobs: 17,
        maxAnalysisAttempts: 34,
        reservedLaterAttempts: 12,
        maxTotalAttempts: 46,
        outputFitGuaranteed: false,
      },
    },
  })
  expect(item.fixture.storage.sources.getGrant("grant-batch4")).toBeNull()
  expect(item.fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
})

it("refuses Send on a saved whole-book review when its route capacity is no longer available", async () => {
  const item = await batchRuntimeFixture(4, false)
  fixtures.push(item)
  bookFixtureAuthority(item.fixture)
  const app = setupApp(item)
  const before = item.fixture.storage.counts()
  expect(item.setup.analysis.analysisPromptVersion).toBe("whole-book-2")
  const origin = "http://127.0.0.1:8787"
  const response = await app.request(
    `${origin}/api/study-setup/${item.execution.normalization.id}/${item.setup.id}`,
    {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ decision: "send" }),
    },
  )
  expect(response.status).toBe(422)
  expect(await response.json()).toMatchObject({
    coverage: { reason: "capacity-unknown", transmission: "not-sent" },
  })
  expect(item.fixture.storage.counts()).toEqual(before)
  expect(bookFixtureTurns(item.fixture)).toHaveLength(0)
})
