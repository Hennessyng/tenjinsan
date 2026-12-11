import { authorizeSource, preflightSubscription } from "@reading-studio/providers"
import { LiveStudyGuardError } from "@reading-studio/storage"
import { sharedBudgetFixture } from "@reading-studio/storage/test-support"
import { Hono } from "hono"
import { afterEach, expect, it, vi } from "vitest"
import { createApp } from "./app.ts"
import { projectOwnerJobs } from "./job-projection.ts"
import { configureJobs } from "./jobs.ts"
import type { AppEnvironment } from "./middleware/access.ts"

const resources: ReturnType<typeof sharedBudgetFixture>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const item of resources.splice(0)) item.fixture.close()
})

it("maps a retry policy-boundary error to a safe conflict without leaking policy internals", async () => {
  // Given
  const item = sharedBudgetFixture()
  resources.push(item)
  const storage = item.fixture.storage
  const app = new Hono<AppEnvironment>()
  app.use("*", (context, next) => {
    context.set("ownerId", "owner-1")
    return next()
  })
  configureJobs(app, storage)
  vi.spyOn(storage.liveStudyGuard, "sharedStatus").mockImplementation(() => {
    throw new LiveStudyGuardError("counter-unknown")
  })
  // When
  const response = await app.request("http://localhost/api/study-jobs/live-0/retry", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expectedSetupRevisionId: "setup-live" }),
  })
  // Then
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({
    error: "Job authorization changed; review current policy",
  })
})
it.each([
  { decision: "send", phase: "retired" },
  { decision: "resume", phase: "retired" },
  { decision: "send", phase: "migration" },
  { decision: "resume", phase: "migration" },
] as const)(
  "$phase $decision is refused before native refresh or scheduling",
  async ({ decision, phase }) => {
    // Given
    const item = sharedBudgetFixture()
    resources.push(item)
    const storage = item.fixture.storage
    switch (phase) {
      case "retired":
        storage.liveStudyBudget.adopt(item.adoption)
        break
      case "migration":
        item.migrationBarrier()
        break
      default:
        throw new TypeError(`Unknown fixture phase: ${phase satisfies never}`)
    }
    const refresh = vi.spyOn(storage.subscriptionLogin, "refresh")
    const scheduled = vi.fn()
    const app = createApp({
      serverHost: "127.0.0.1",
      libraryOwnerId: "owner-1",
      sources: storage.sources,
      reviewStorage: storage,
      interviews: storage.interviews,
      onSetupSend: scheduled,
      security: {
        trustedOrigins: ["http://127.0.0.1:8787"],
        trustProxy: false,
        apiBodyBytes: 8192,
        loginBodyBytes: 4096,
        loginRateLimit: { attempts: 5, windowMs: 60000 },
        uploadBodyBytes: 8192,
      },
    })
    const before = item.history()
    // When
    const response = await app.request(
      "http://127.0.0.1:8787/api/study-setup/normalization-1/setup-live",
      {
        method: "POST",
        headers: { origin: "http://127.0.0.1:8787", "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      },
    )
    // Then
    expect(response.status).toBe(409)
    expect(refresh).not.toHaveBeenCalled()
    expect(scheduled).not.toHaveBeenCalled()
    expect(item.history()).toBe(before)
  },
)

it("retirement gates provider preflight and dispatch authorization while projecting shared17/20", async () => {
  // Given
  const item = sharedBudgetFixture()
  resources.push(item)
  const storage = item.fixture.storage
  const job = storage.execution.getJob("live-0")
  if (!job) throw new TypeError("Fixture job missing")
  storage.liveStudyBudget.adopt(item.adoption)
  const authority = {
    storage,
    ownerId: "owner-1",
    installationId: "installation-1",
    localSubscriptions: true,
  }
  const refresh = vi.spyOn(storage.subscriptionLogin, "refresh")
  // When / Then
  await expect(preflightSubscription(authority, job)).rejects.toThrow("retired")
  expect(() => authorizeSource(authority, job)).toThrow("retired")
  expect(refresh).not.toHaveBeenCalled()
  const projection = projectOwnerJobs(storage, "owner-1")
  expect(projection.jobs).toHaveLength(2)
  for (const projected of projection.jobs) {
    expect(projected).toMatchObject({
      callBudgetRemaining: 17,
      callBudgetLimit: 20,
      canRetry: false,
    })
    expect(projected.explanation).toContain("retired")
  }
})
