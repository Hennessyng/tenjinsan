import { LocalSubscriptionSession, NormalizationRevision } from "@reading-studio/contracts"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { appSummaryFixture, summaryOutput } from "./app-summary-fixture.ts"

const fixtures: Awaited<ReturnType<typeof appSummaryFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.close()
    expect(fixture.network).not.toHaveBeenCalled()
    expect(fixture.session.connect).not.toHaveBeenCalled()
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
const reviewSchema = z.object({
  setupId: z.string(),
  reviewBinding: z.string(),
  policy: z.object({
    version: z.literal("app-summary-1"),
    maxRequestBytes: z.number(),
    maxCollectedResponseBytes: z.number(),
    timeoutMs: z.number(),
    maxAttempts: z.literal(1),
    providerTokens: z.literal("uncontrolled"),
    providerInternalRequests: z.literal("uncontrolled"),
    providerCost: z.literal("uncontrolled"),
  }),
  requestBytes: z.number().positive(),
})
async function draft(fixture: Awaited<ReturnType<typeof appSummaryFixture>>) {
  const { response, body } = await fixture.draft()
  expect(response.status).toBe(201)
  return reviewSchema.parse(body)
}
const consent = (review: z.infer<typeof reviewSchema>) => ({
  reviewBinding: review.reviewBinding,
  acknowledgeLimits: true,
  acknowledgeOmissions: true,
})

it("generates and reopens the same saved ordinary summary without capacity, interviews or a connection", async () => {
  // Given: ordinary production application, synthetic account/transport, no capacity certificate.
  const fixture = await appSummaryFixture()
  fixtures.push(fixture)
  const review = await draft(fixture)
  expect(review.requestBytes).toBeLessThanOrEqual(review.policy.maxRequestBytes)
  expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  const endpoint = `/api/summaries/${fixture.normalization.id}/${review.setupId}`
  // When: exact explicit Send, normal worker, then storage closes and reopens.
  expect((await fixture.post(endpoint, consent(review))).status).toBe(202)
  const result = await fixture.run()
  expect(result).toMatchObject({ kind: "provider", job: { state: "completed" } })
  const saved = await (await fixture.get(endpoint)).json()
  await fixture.reopen()
  const reopened = await fixture.get(endpoint)
  // Then: authored output and source identity survive; reading does not reconnect or generate.
  expect(reopened.status).toBe(200)
  expect(await reopened.json()).toEqual(saved)
  expect(saved).toMatchObject({
    output: summaryOutput,
    normalization: { id: fixture.normalization.id },
    setup: { studyId: fixture.studyId },
    job: { state: "completed" },
  })
  expect(fixture.storage.counts()).toMatchObject({
    jobs: 1,
    attempts: 1,
    questions: 0,
    lessons: 0,
  })
  expect(await fixture.requests()).toHaveLength(1)
  const sent = (await fixture.requests())[0]?.input.map((item) => item.text).join("") ?? ""
  for (const resource of fixture.normalization.resources)
    if (resource.status === "included")
      for (const block of resource.blocks) expect(sent).toContain(block.text)
})

it.each(["binding", "limits", "destination", "model", "source"] as const)(
  "refuses Send when reviewed %s authority changes, before grants or attempts",
  async (change) => {
    // Given
    const fixture = await appSummaryFixture()
    fixtures.push(fixture)
    const review = await draft(fixture)
    const body = { ...consent(review) }
    switch (change) {
      case "binding":
        body.reviewBinding = "0".repeat(64)
        break
      case "limits":
        body.acknowledgeLimits = false
        break
      case "destination":
        fixture.session.status.mockReturnValue(
          LocalSubscriptionSession.parse({
            ...fixture.metadata,
            account: { ...fixture.metadata.account, accountId: "different-synthetic-account" },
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
    const response = await fixture.post(
      `/api/summaries/${fixture.normalization.id}/${review.setupId}`,
      body,
    )
    // Then
    expect(response.status).toBe(409)
    expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    expect(fixture.session.session).not.toHaveBeenCalled()
  },
)

it("refuses an oversized complete request before consent without truncating source", async () => {
  // Given
  const graph = completeGraphFixtures("openrouter")
  const document = NormalizationRevision.parse({
    ...graph.normalization,
    resources: graph.normalization.resources.map((resource) =>
      resource.status === "included"
        ? {
            ...resource,
            blocks: resource.blocks.map((block) => ({ ...block, text: "🧭".repeat(9000) })),
          }
        : resource,
    ),
  })
  const fixture = await appSummaryFixture(document)
  fixtures.push(fixture)
  // When
  const { response, body } = await fixture.draft()
  // Then
  expect(response.status).toBe(422)
  expect(body).toMatchObject({
    error: "summary-request-limit",
    transmission: "not-sent",
    policy: { version: "app-summary-1" },
  })
  expect(fixture.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
})

it("requires partial-extraction acknowledgement and keeps omission notices with the saved result", async () => {
  // Given
  const graph = completeGraphFixtures("openrouter")
  const document = NormalizationRevision.parse({
    ...graph.normalization,
    coverage: "partial",
    omissions: [{ path: "missing.txt", reason: "Synthetic unreadable appendix" }],
  })
  const fixture = await appSummaryFixture(document)
  fixtures.push(fixture)
  const review = await draft(fixture)
  const endpoint = `/api/summaries/${document.id}/${review.setupId}`
  // When
  const refused = await fixture.post(endpoint, { ...consent(review), acknowledgeOmissions: false })
  expect(refused.status).toBe(409)
  expect((await fixture.post(endpoint, consent(review))).status).toBe(202)
  await fixture.run()
  // Then
  expect(await (await fixture.get(endpoint)).json()).toMatchObject({
    output: summaryOutput,
    normalization: { coverage: "partial", omissions: document.omissions },
  })
})

it.each([
  {
    mode: "malformed",
    output: { summary: "" },
    state: "failed",
    usage: { kind: "known", inputTokens: 8, outputTokens: 4 },
  },
  {
    mode: "oversized",
    output: { ...summaryOutput, summary: "x".repeat(70000) },
    state: "paused",
    usage: { kind: "unknown" },
  },
  {
    mode: "unknown",
    output: { fixtureTransport: "disconnect" },
    state: "paused",
    usage: { kind: "unknown" },
  },
  {
    mode: "rate-limited",
    output: { fixtureTransport: "rate-limited" },
    state: "paused",
    usage: { kind: "unknown" },
  },
])(
  "saves actionable $mode status with no automatic second attempt",
  async ({ output, state, usage }) => {
    // Given
    const fixture = await appSummaryFixture()
    fixtures.push(fixture)
    const review = await draft(fixture)
    const endpoint = `/api/summaries/${fixture.normalization.id}/${review.setupId}`
    await fixture.post(endpoint, consent(review))
    // When
    await fixture.run(output)
    const response = await fixture.get(endpoint)
    const status = z
      .object({ output: z.null(), job: z.object({ state: z.string() }) })
      .parse(await response.json())
    await fixture.post(endpoint, consent(review))
    await fixture.run()
    // Then
    expect(status.job.state).toBe(state)
    expect(fixture.storage.execution.listAttempts(`summary-${review.setupId}`)).toHaveLength(1)
    expect(fixture.storage.execution.getJob(`summary-${review.setupId}`)?.usage).toEqual(usage)
    expect(await fixture.requests()).toHaveLength(1)
  },
)
