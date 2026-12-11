import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { appSummaryFixture } from "./app-summary-fixture.ts"

const fixtures: Awaited<ReturnType<typeof appSummaryFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("lists saved summary and draft links without connection access, generation or a fresh review", async () => {
  // Given
  const fixture = await appSummaryFixture()
  fixtures.push(fixture)
  const review = z
    .object({ setupId: z.string(), reviewBinding: z.string() })
    .parse((await fixture.draft()).body)
  const endpoint = `/api/summaries/${fixture.normalization.id}`
  await fixture.post(`${endpoint}/${review.setupId}`, {
    reviewBinding: review.reviewBinding,
    acknowledgeLimits: true,
    acknowledgeOmissions: true,
  })
  await fixture.run()
  await fixture.reopen()
  // When
  const response = await fixture.get(endpoint)
  // Then
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    studies: [{ id: fixture.studyId }],
    summaries: [{ setupId: review.setupId, studyId: fixture.studyId, state: "completed" }],
  })
  expect(fixture.storage.counts()).toMatchObject({ setups: 1, jobs: 1, attempts: 1 })
  expect(await fixture.requests()).toHaveLength(1)
  expect(await (await fixture.get(`${endpoint}/${review.setupId}`)).json()).toMatchObject({
    usageReported: true,
    attempts: 1,
  })
})

it.each(["queued", "running", "unknown"] as const)(
  "stops %s summary work through the existing owner-job HTTP endpoint",
  async (state) => {
    // Given
    const fixture = await appSummaryFixture()
    fixtures.push(fixture)
    const review = z
      .object({ setupId: z.string(), reviewBinding: z.string() })
      .parse((await fixture.draft()).body)
    const endpoint = `/api/summaries/${fixture.normalization.id}/${review.setupId}`
    await fixture.post(endpoint, {
      reviewBinding: review.reviewBinding,
      acknowledgeLimits: true,
      acknowledgeOmissions: true,
    })
    let running: ReturnType<typeof fixture.run> | undefined
    switch (state) {
      case "queued":
        break
      case "running":
        running = fixture.run({
          summary: "Held synthetic output",
          fixtureTransport: "hold-after-item",
        })
        await vi.waitFor(async () => expect(await fixture.requests()).toHaveLength(1), {
          timeout: 10000,
        })
        break
      case "unknown":
        await fixture.run({ fixtureTransport: "disconnect" })
        break
      default: {
        const unreachable: never = state
        throw new TypeError(unreachable)
      }
    }
    expect(await (await fixture.get(endpoint)).json()).toMatchObject({ usageReported: false })
    // When
    const response = await fixture.post(
      `/api/study-jobs/summary-${review.setupId}/${state === "unknown" ? "resolve" : "cancel"}`,
      state === "queued"
        ? { expectedSetupRevisionId: review.setupId }
        : {
            expectedSetupRevisionId: review.setupId,
            choice: "stop-approved",
            confirmation: "stop-approved",
            reason:
              "Reader explicitly stopped this summary and acknowledged uncertain remote usage.",
          },
    )
    await running
    // Then
    expect(response.status).toBe(200)
    expect(await (await fixture.get(endpoint)).json()).toMatchObject({
      output: null,
      job: { state: "cancelled" },
    })
    expect(fixture.storage.execution.listAttempts(`summary-${review.setupId}`)).toHaveLength(
      state === "queued" ? 0 : 1,
    )
  },
)
