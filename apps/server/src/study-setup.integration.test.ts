import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

const fixtures: Awaited<ReturnType<typeof sourceViewerFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
})
async function session() {
  const fixture = await sourceViewerFixture({
    managedChatGPT: true,
  })
  fixtures.push(fixture)
  if (!fixture.managed) throw new TypeError("Missing managed server fixture")
  const login = await fetch(`${fixture.origin}/login`, {
    method: "POST",
    headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fixture.credentials),
    redirect: "manual",
  })
  const cookie = login.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ")
  return {
    ...fixture,
    managed: fixture.managed,
    headers: {
      cookie,
      origin: fixture.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
  }
}
it("providers setup persists a whole-book draft without granting or enqueuing any cloud work", async () => {
  // Given
  const fixture = await session()
  // When
  const response = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams(managedServerChoice),
    redirect: "manual",
  })
  // Then
  expect(response.status).toBe(303)
  expect(fixture.storage.counts()).toMatchObject({
    setups: 1,
    grants: 0,
    runs: 0,
    jobs: 0,
    attempts: 0,
  })
  const location = response.headers.get("location")
  expect(location).toBeTruthy()
  const setupId =
    location === null ? null : new URL(location, fixture.origin).pathname.split("/").at(-1)
  const setup = fixture.storage.sources.getSetup(setupId)
  expect(setup?.analysis.scope.kind).toBe("whole-document")
  expect(setup?.analysis.scope.selected.map((resource) => resource.resourcePath)).toEqual([
    "chapter-one.xhtml",
    "chapter-two.xhtml",
  ])
  expect(setup?.analysis.scope.exclusions).toEqual([])
})
it("providers setup rejects Send after connection loss without persisting an active grant or API substitution", async () => {
  // Given
  const fixture = await session()
  const draft = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams(managedServerChoice),
    redirect: "manual",
  })
  fixture.managed.canDispatch.mockReturnValue(false)
  // When
  const response = await fetch(`${fixture.origin}${draft.headers.get("location")}`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams({ decision: "send" }),
  })
  // Then
  expect(response.status).toBe(409)
  expect(fixture.storage.counts()).toMatchObject({ setups: 1, grants: 0, jobs: 0, attempts: 0 })
})
it("providers setup binds Send to the stored draft and replays its saved status without another grant", async () => {
  // Given
  const fixture = await session()
  const draft = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams(managedServerChoice),
    redirect: "manual",
  })
  const location = draft.headers.get("location")
  // When
  const response = await fetch(`${fixture.origin}${location}`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams({ decision: "send" }),
  })
  // Then
  expect(response.status).toBe(200)
  const id = location === null ? null : new URL(location, fixture.origin).pathname.split("/").at(-1)
  const grant = fixture.storage.sources.getGrant(`grant-${id}`)
  expect(grant).toMatchObject({
    kind: "active",
    setupRevisionId: id,
    categories: ["book-text", "derived-study-material", "reader-context"],
  })
  expect(fixture.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
  const replay = await fetch(`${fixture.origin}${location}`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams({ decision: "send" }),
  })
  expect(replay.status).toBe(200)
  expect(fixture.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
})
it.each([
  { provider: "unlisted" },
  { provider: "openai" },
  { provider: "openai", model: "arbitrary-model" },
  { provider: "anthropic", model: "arbitrary-model" },
  { provider: "openrouter", model: "study-model" },
  { provider: "codex", model: "study-model" },
  { provider: "chatgpt-subscription", model: "unlisted-model" },
])("providers setup rejects invalid choices %j without a persisted setup", async (choices) => {
  // Given
  const fixture = await session()
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-never-use")
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic-never-use")
  // When
  const response = await fetch(`${fixture.origin}/sources/revision-fixture/setup`, {
    method: "POST",
    headers: fixture.headers,
    body: new URLSearchParams(choices),
  })
  // Then
  expect(response.status).toBe(400)
  expect(fixture.storage.counts().setups).toBe(0)
})

it("refuses legacy Grok draft selection without invoking another provider", async () => {
  // Given
  const fixture = await session()
  // When
  const response = await fetch(`${fixture.origin}/api/study-setup/revision-fixture`, {
    method: "POST",
    headers: { origin: fixture.origin, "content-type": "application/json" },
    body: JSON.stringify({ provider: "grok-subscription", model: "study-model" }),
  })
  // Then
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({
    error: "subscription-unverified",
    transmission: "not-sent",
  })
  expect(fixture.storage.counts()).toMatchObject({ setups: 0, grants: 0, jobs: 0, attempts: 0 })
  expect(fixture.managed.refresh).not.toHaveBeenCalled()
})

it.each(["hosted-draft", "forwarded-draft", "forwarded-send"] as const)(
  "keeps managed Setup local-only for %s without granting or dispatching",
  async (scenario) => {
    // Given
    const fixture = await sourceViewerFixture({
      managedChatGPT: true,
      serverHost: scenario === "hosted-draft" ? "0.0.0.0" : "127.0.0.1",
    })
    fixtures.push(fixture)
    if (!fixture.managed) throw new TypeError("Missing managed server fixture")
    const headers = { origin: fixture.origin, "content-type": "application/json" }
    let path = `${fixture.origin}/api/study-setup/revision-fixture`
    let body: unknown = managedServerChoice
    if (scenario === "forwarded-send") {
      const created = await fetch(path, {
        method: "POST",
        headers,
        body: JSON.stringify(managedServerChoice),
      })
      expect(created.status).toBe(201)
      path += `/${z.object({ setupId: z.string() }).parse(await created.json()).setupId}`
      body = { decision: "send" }
    }
    // When
    const response = await fetch(path, {
      method: "POST",
      headers: {
        ...headers,
        ...(scenario === "hosted-draft" ? {} : { "x-forwarded-for": "192.0.2.1" }),
      },
      body: JSON.stringify(body),
    })
    // Then
    expect(response.status).toBe(scenario === "forwarded-send" ? 403 : 409)
    expect(await response.json()).toMatchObject({
      error: scenario === "forwarded-send" ? "local-only" : "subscription-unverified",
      transmission: "not-sent",
    })
    expect(fixture.storage.counts()).toMatchObject({
      setups: scenario === "forwarded-send" ? 1 : 0,
      grants: 0,
      jobs: 0,
      attempts: 0,
    })
    expect(fixture.managed.refresh).not.toHaveBeenCalled()
  },
)
