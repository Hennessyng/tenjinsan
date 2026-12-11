import { afterEach, expect, it, vi } from "vitest"
import { discoveryFixture } from "./testing/discovery-fixture.ts"

const fixtures: Awaited<ReturnType<typeof discoveryFixture>>[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const fixture of fixtures.splice(0)) await fixture.close()
})
async function fixture(local = true) {
  const value = await discoveryFixture(local)
  fixtures.push(value)
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic-never-use")
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("External network forbidden")
    }),
  )
  return value
}

it.each([true, false])(
  "offers only cached local ChatGPT choices (local: %s) without legacy/API discovery",
  async (local) => {
    // Given
    const value = await fixture(local)
    // When
    const response = await value.app.request(
      `${value.origin}/api/study-setup/${value.graph.normalization.id}`,
    )
    // Then
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      choices: local
        ? [
            {
              provider: "chatgpt-subscription",
              model: "listed-model",
              access: { kind: "listed-unverified" },
            },
          ]
        : [],
    })
    expect(value.legacyModels).not.toHaveBeenCalled()
    expect(value.grokStatus).not.toHaveBeenCalled()
    expect(value.refresh).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  },
)

it("does not expose a local catalog through forwarded Setup requests", async () => {
  // Given
  const value = await fixture()
  // When
  const response = await value.app.request(
    `${value.origin}/api/study-setup/${value.graph.normalization.id}`,
    { headers: { "x-forwarded-for": "192.0.2.1" } },
  )
  // Then
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ deployment: "hosted", choices: [] })
  expect(value.chatStatus).not.toHaveBeenCalled()
  expect(value.refresh).not.toHaveBeenCalled()
})

it.each([
  "grok-subscription/connect",
  "grok-subscription/refresh",
  "grok-subscription/disconnect",
  "claude-subscription/connect",
  "claude-subscription/disconnect",
])("keeps legacy %s read-only without changing connection state", async (path) => {
  // Given
  const value = await fixture()
  const before = value.storage.counts()
  // When
  const response = await value.app.request(`${value.origin}/api/subscription-connections/${path}`, {
    method: "POST",
    headers: { origin: value.origin, "content-type": "application/json" },
    body: "{}",
  })
  // Then
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({
    error: "route-re-review-required",
    transmission: "not-sent",
  })
  expect(value.grokConnect).not.toHaveBeenCalled()
  expect(value.refresh).not.toHaveBeenCalled()
  expect(value.storage.counts()).toEqual(before)
})

it("keeps the legacy Codex endpoint readable but never opens its account or login flow", async () => {
  // Given
  const value = await fixture()
  // When
  const read = await value.app.request(`${value.origin}/api/provider-connections/codex`)
  const connect = await value.app.request(
    `${value.origin}/api/provider-connections/codex/connect`,
    {
      method: "POST",
      headers: { origin: value.origin, "content-type": "application/json" },
      body: "{}",
    },
  )
  // Then
  expect(await read.json()).toMatchObject({
    available: false,
    status: "read-only",
    reason: "route-re-review-required",
  })
  expect(connect.status).toBe(409)
  expect(value.legacyModels).not.toHaveBeenCalled()
  expect(value.legacyConnect).not.toHaveBeenCalled()
})

it.each(["none", "generic", "completed", "refused", "foreign"] as const)(
  "reports model access from matching native receipts, not catalog or generic completion (%s)",
  async (kind) => {
    // Given
    const value = await fixture()
    const id = kind === "none" ? undefined : value.nativeReceipt(kind)
    // When
    const response = await value.app.request(`${value.origin}/api/subscription-connections`)
    // Then
    expect(response.status).toBe(200)
    const expected =
      kind === "completed"
        ? { kind: "observed-inference", requestId: id }
        : kind === "refused"
          ? { kind: "execution-unavailable", requestId: id, reason: "rate-limited" }
          : { kind: "listed-unverified" }
    expect(await response.json()).toMatchObject({
      connections: [
        { provider: "chatgpt-subscription", models: [{ model: "listed-model", access: expected }] },
        {
          provider: "claude-subscription",
          status: "legacy-read-only",
          canConnect: false,
          canDispatch: false,
        },
        {
          provider: "grok-subscription",
          status: "legacy-read-only",
          canConnect: false,
          canDispatch: false,
        },
      ],
    })
    expect(value.refresh).not.toHaveBeenCalled()
  },
)

it("returns saved legacy consent as history with re-review required, never a Resume path", async () => {
  // Given
  const value = await fixture()
  const setup = value.legacyGrant()
  const original = value.storage.sources.getSetup(setup)
  // When
  const response = await value.app.request(
    `${value.origin}/api/study-setup/${value.graph.normalization.id}/${setup}`,
  )
  // Then
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    decision: "send",
    reviewRequired: true,
    canResume: false,
    schedulingFailure: "route-re-review-required",
    reviewUrl: `/sources/${value.graph.normalization.id}/setup?studyId=${value.graph.setup.studyId}&editionId=${value.graph.edition.id}`,
  })
  expect(value.storage.sources.getSetup(setup)).toEqual(original)
  expect(value.storage.counts().attempts).toBe(0)
  expect(value.legacyModels).not.toHaveBeenCalled()
})

it.each(["provider", "consent"])(
  "routes the legacy revision %s action to ordinary local re-review without changing records",
  async (action) => {
    // Given
    const value = await fixture()
    const setupId = value.legacyGrant()
    const original = value.storage.sources.getSetup(setupId)
    // When
    const response = await value.app.request(
      `${value.origin}/api/revision-page/${value.graph.setup.studyId}`,
      {
        method: "POST",
        headers: { origin: value.origin, "content-type": "application/json" },
        body: JSON.stringify({
          action,
          expectedSetupRevisionId: setupId,
          ...(action === "provider" ? { provider: "anthropic", model: "claude-sonnet-4-6" } : {}),
        }),
      },
    )
    // Then
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: "route-re-review-required",
      reviewUrl: expect.stringContaining(`/sources/${value.graph.normalization.id}/setup`),
    })
    expect(value.storage.sources.getSetup(setupId)).toEqual(original)
    expect(value.storage.counts().attempts).toBe(0)
  },
)
