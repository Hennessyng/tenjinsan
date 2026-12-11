import {
  APP_SUMMARY_POLICY,
  LocalSubscriptionSession,
  NormalizationRevision,
} from "@reading-studio/contracts"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { appSummaryFixture } from "./app-summary-fixture.ts"

const fixtures: Awaited<ReturnType<typeof appSummaryFixture>>[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const fixture of fixtures.splice(0)) {
    await fixture.close()
    expect(fixture.network).not.toHaveBeenCalled()
    expect(fixture.session.connect).not.toHaveBeenCalled()
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function sentSummary() {
  const fixture = await appSummaryFixture()
  fixtures.push(fixture)
  const { response, body } = await fixture.draft()
  expect(response.status).toBe(201)
  const review = z.object({ setupId: z.string(), reviewBinding: z.string() }).parse(body)
  const endpoint = `/api/summaries/${fixture.normalization.id}/${review.setupId}`
  expect(
    (
      await fixture.post(endpoint, {
        reviewBinding: review.reviewBinding,
        acknowledgeLimits: true,
        acknowledgeOmissions: true,
      })
    ).status,
  ).toBe(202)
  return { fixture, review, endpoint }
}

it.each(["destination", "model", "source"] as const)(
  "rechecks %s binding at worker dispatch before reserving an attempt",
  async (change) => {
    // Given
    const { fixture, review, endpoint } = await sentSummary()
    switch (change) {
      case "destination":
        fixture.session.status.mockReturnValue(
          LocalSubscriptionSession.parse({
            ...fixture.metadata,
            account: { ...fixture.metadata.account, accountId: "changed-after-consent" },
          }),
        )
        break
      case "model":
        fixture.session.status.mockReturnValue(
          LocalSubscriptionSession.parse({ ...fixture.metadata, models: [] }),
        )
        break
      case "source":
        await fixture.draft()
        break
      default: {
        const unreachable: never = change
        throw new TypeError(unreachable)
      }
    }
    // When
    await fixture.run()
    // Then
    expect(await (await fixture.get(endpoint)).json()).toMatchObject({ output: null })
    expect(fixture.storage.execution.getJob(`summary-${review.setupId}`)?.state).not.toBe(
      "completed",
    )
    expect(fixture.storage.execution.listAttempts(`summary-${review.setupId}`)).toHaveLength(0)
    expect(fixture.session.session).not.toHaveBeenCalled()
  },
)

it("ends active inference waiting at the app deadline with unknown usage and no automatic retry", async () => {
  // Given
  const { fixture, review, endpoint } = await sentSummary()
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const work = fixture.run({
    summary: "held synthetic response",
    fixtureTransport: "hold-after-item",
  })
  await vi.waitFor(async () => expect(await fixture.requests()).toHaveLength(1), { timeout: 10000 })
  // When
  await vi.advanceTimersByTimeAsync(APP_SUMMARY_POLICY.timeoutMs)
  await work
  vi.useRealTimers()
  // Then
  expect(await (await fixture.get(endpoint)).json()).toMatchObject({
    output: null,
    job: { state: "paused", reason: "outcome_unknown", usage: { kind: "unknown" } },
  })
  expect(fixture.storage.execution.listAttempts(`summary-${review.setupId}`)).toHaveLength(1)
  expect((await fixture.run()).kind).toBe("idle")
})

it("cancels transmitted work without recalling text or zeroing uncertain usage", async () => {
  // Given
  const { fixture, review, endpoint } = await sentSummary()
  const work = fixture.run({
    summary: "held synthetic response",
    fixtureTransport: "hold-after-item",
  })
  await vi.waitFor(async () => expect(await fixture.requests()).toHaveLength(1), { timeout: 10000 })
  // When
  fixture.storage.execution.requestCancellation({ jobId: `summary-${review.setupId}` })
  await work
  // Then
  expect(await (await fixture.get(endpoint)).json()).toMatchObject({
    output: null,
    job: { state: "cancelled", usage: { kind: "unknown" } },
  })
  expect(fixture.storage.execution.listAttempts(`summary-${review.setupId}`)).toHaveLength(1)
  expect(await fixture.requests()).toHaveLength(1)
})

it("refuses oversized complete frames before book text, retaining unknown rather than invented zero usage", async () => {
  // Given: tool input fits, but real RPC framing crosses the app limit.
  const baseline = await appSummaryFixture()
  fixtures.push(baseline)
  const measured = z.object({ requestBytes: z.number() }).parse((await baseline.draft()).body)
  const first = baseline.normalization.resources.flatMap((resource) =>
    resource.status === "included" ? resource.blocks : [],
  )[0]
  if (!first) throw new TypeError("Missing synthetic source block")
  const document = NormalizationRevision.parse({
    ...baseline.normalization,
    resources: baseline.normalization.resources.map((resource) =>
      resource.status === "included"
        ? {
            ...resource,
            blocks: resource.blocks.map((block) =>
              block.id === first.id
                ? { ...block, text: block.text + "x".repeat(31900 - measured.requestBytes) }
                : block,
            ),
          }
        : resource,
    ),
  })
  const fixture = await appSummaryFixture(document)
  fixtures.push(fixture)
  const drafted = await fixture.draft()
  expect(drafted.response.status).toBe(201)
  const review = z
    .object({ setupId: z.string(), reviewBinding: z.string(), requestBytes: z.number() })
    .parse(drafted.body)
  expect(review.requestBytes).toBeGreaterThanOrEqual(31900)
  expect(review.requestBytes).toBeLessThanOrEqual(APP_SUMMARY_POLICY.maxRequestBytes)
  const endpoint = `/api/summaries/${document.id}/${review.setupId}`
  await fixture.post(endpoint, {
    reviewBinding: review.reviewBinding,
    acknowledgeLimits: true,
    acknowledgeOmissions: true,
  })
  // When
  await fixture.run()
  // Then
  expect(await fixture.requests()).toHaveLength(0)
  expect(await (await fixture.get(endpoint)).json()).toMatchObject({
    output: null,
    job: { state: "paused", reason: "outcome_unknown", usage: { kind: "unknown" } },
  })
})

it("identifies empty extraction separately from oversized input before saving a review", async () => {
  // Given
  const graph = completeGraphFixtures("openrouter")
  const document = NormalizationRevision.parse({
    ...graph.normalization,
    resources: graph.normalization.resources.map((resource) => ({
      ...resource,
      blocks: resource.blocks.map((block) => ({ ...block, text: "  \n" })),
    })),
  })
  const fixture = await appSummaryFixture(document)
  fixtures.push(fixture)
  // When
  const { response, body } = await fixture.draft()
  // Then
  expect(response.status).toBe(422)
  expect(body).toMatchObject({ error: "summary-empty-input", transmission: "not-sent" })
  expect(fixture.storage.counts()).toMatchObject({ setups: 0, grants: 0, jobs: 0, attempts: 0 })
})
