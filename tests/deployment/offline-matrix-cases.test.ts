import { afterEach, expect, it } from "vitest"
import { matrixSend, matrixSetupId } from "./matrix-inference-boundary.ts"
import { runProviderFailureCase } from "./matrix-provider-failures.ts"
import { runAcceptedCrashCase, runCancelledStaleCase } from "./matrix-worker-cases.ts"
import { offlineMatrixFixture } from "./offline-matrix-fixture.ts"

const fixtures: Awaited<ReturnType<typeof offlineMatrixFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})
async function fixture(mode: Parameters<typeof offlineMatrixFixture>[0]) {
  const value = await offlineMatrixFixture(mode)
  fixtures.push(value)
  return value
}

it.each(["malformed-output", "invalid-citation"] as const)(
  "retains local %s receipt/publication fences from seeded synthetic history",
  async (fault) => {
    // Given
    const value = await fixture("local")
    // When
    const result = await runProviderFailureCase(value.deployment, value.createSetup, fault)
    // Then
    expect(result).toMatchObject({
      job: "failed",
      attempts: ["response-received", "response-received"],
    })
    expect(result.lineage.setup?.jobs.find((job) => job.state === "failed")).toMatchObject({
      stage: fault === "invalid-citation" ? "questions" : "analysis",
      failureCode: "malformed-output",
    })
    expect(result.lineage.setup?.lessonId).toBeNull()
    expect(result.lineage.setup?.publicationId).toBeNull()
  },
)

it("retains unknown usage and explicit stop across offline lease recovery", async () => {
  // Given
  const value = await fixture("local")
  // When
  const result = await runAcceptedCrashCase(value.deployment, value.createSetup, value.post)
  // Then
  expect(result).toMatchObject({ job: "paused", attempts: ["outcome_unknown"] })
  expect(value.observations()).toMatchObject({ restarted: 1, seededAccepted: 1 })
  expect(result.lineage.setup?.jobs[0]?.attempts).toMatchObject([
    { state: "outcome_unknown", resolution: "stop-approved", usage: "unknown" },
  ])
})

it("retains acknowledged cancellation and stale-commit rejection without a provider switch", async () => {
  // Given
  const value = await fixture("local")
  // When
  const result = await runCancelledStaleCase(value.deployment, value.createSetup, value.post)
  // Then
  expect(result.job).toBe("cancelled")
  expect(value.observations()).toMatchObject({ captured: true, fenced: true, seededAccepted: 1 })
  expect(result.lineage.setup?.jobs[0]?.attempts).toMatchObject([
    { state: "outcome_unknown", resolution: "stop-approved", usage: "unknown" },
  ])
})

it.each(["hosted", "legacy-api"] as const)(
  "records %s inference refusal rather than starting fault/worker workflows",
  async (mode) => {
    // Given
    const value = await fixture(mode)
    const before = await value.deployment.snapshot()
    // When
    const failure = await runProviderFailureCase(
      value.deployment,
      value.createSetup,
      "malformed-output",
    )
    const crash = await runAcceptedCrashCase(value.deployment, value.createSetup, value.post)
    const stale = await runCancelledStaleCase(value.deployment, value.createSetup, value.post)
    // Then
    for (const result of [failure, crash, stale])
      expect(result).toMatchObject({
        http: mode === "hosted" ? 409 : 400,
        job: "blocked",
        attempts: [],
        blocked: expect.any(String),
      })
    expect((await value.deployment.snapshot()).counts).toEqual(before.counts)
    expect(value.observations()).toEqual({
      restarted: 0,
      captured: false,
      fenced: false,
      seededAccepted: 0,
    })
    expect(await value.deployment.wireCount()).toBe(0)
  },
)

it("does not normalize an unexpected Setup server error into an acceptable route refusal", async () => {
  await expect(
    matrixSetupId({ status: () => 500, json: async () => ({ error: "scope-limit" }) }),
  ).rejects.toThrow("Unexpected Setup HTTP 500")
})
it("does not interpret saved legacy consent as new inference eligibility", async () => {
  await expect(
    matrixSend(
      {
        status: () => 200,
        json: async () => ({ reviewRequired: true, schedulingFailure: "route-re-review-required" }),
      },
      "saved-legacy",
    ),
  ).rejects.toMatchObject({ name: "MatrixInferenceBlocked", status: 200, setupId: "saved-legacy" })
})
it("does not hide a non-route scheduling failure as a successful boundary case", async () => {
  await expect(
    matrixSend(
      { status: () => 200, json: async () => ({ schedulingFailure: "bank-incompatible" }) },
      "synthetic",
    ),
  ).rejects.toThrow("Unexpected Send scheduling failure")
})
it("requires a real grant-shaped success response before accepting Send", async () => {
  await expect(
    matrixSend({ status: () => 200, json: async () => ({}) }, "synthetic"),
  ).rejects.toThrow()
})
