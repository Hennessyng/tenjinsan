import { defaultSettings } from "@reading-studio/providers"
import { afterEach, beforeEach, expect, test } from "vitest"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

let fixture: Awaited<ReturnType<typeof sourceViewerFixture>>
let cookie: string
beforeEach(async () => {
  fixture = await sourceViewerFixture({ managedChatGPT: true })
  fixture.storage.sources.appendSetup({
    parentRevisionId: null,
    record: {
      id: "setup-ui",
      studyId: "study-fixture",
      editionId: "edition-fixture",
      analysis: {
        editionHash: "a".repeat(64),
        normalizationRevisionId: "revision-fixture",
        scope: {
          kind: "partial",
          selected: [
            { resourcePath: "chapter-one.xhtml", blockIds: ["opening", "passage", "unsafe"] },
          ],
          exclusions: [],
        },
        provider: "openai",
        model: "fixture",
        analysisPromptVersion: "analysis-1",
        analysisSchemaVersion: "analysis-1",
        settings: defaultSettings,
      },
      generation: {
        promptVersion: "generation-1",
        schemaVersion: "generation-1",
        settings: defaultSettings,
      },
    },
  })
  const response = await fetch(`${fixture.origin}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fixture.credentials),
  })
  cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ")
})
afterEach(async () => fixture.close())

function submit(fields: Readonly<Record<string, string>>) {
  return fetch(`${fixture.origin}/revisions/study-fixture`, {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: fixture.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields),
  })
}

test("redirects a legacy native provider form to explicit managed Setup review without consent transfer", async () => {
  // Given / When
  const response = await submit({
    action: "provider",
    provider: "anthropic",
    expectedSetupRevisionId: "setup-ui",
  })
  // Then
  expect(response.status).toBe(303)
  const review = "/sources/revision-fixture/setup?studyId=study-fixture&editionId=edition-fixture"
  expect(response.headers.get("location")).toBe(review)
  expect(fixture.storage.sources.getLatestSetup("study-fixture")?.id).toBe("setup-ui")
  expect(fixture.storage.counts()).toMatchObject({ setups: 1, grants: 0 })
  const drafted = await fetch(`${fixture.origin}${review}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: fixture.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(managedServerChoice),
  })
  expect(drafted.status).toBe(303)
  expect(fixture.storage.sources.getLatestSetup("study-fixture")?.analysis.provider).toBe(
    "chatgpt-subscription",
  )
  expect(fixture.storage.sources.getSetup("setup-ui")?.analysis.provider).toBe("openai")
  expect(fixture.storage.counts().grants).toBe(0)
})

test("redirects forged historical consent to re-review without creating a grant", async () => {
  // Given / When
  const response = await submit({ action: "consent", expectedSetupRevisionId: "setup-ui" })
  // Then
  expect(response.status).toBe(303)
  expect(response.headers.get("location")).toBe(
    "/sources/revision-fixture/setup?studyId=study-fixture&editionId=edition-fixture",
  )
  expect(fixture.storage.sources.getLatestSetup("study-fixture")?.id).toBe("setup-ui")
  expect(fixture.storage.counts().grants).toBe(0)
})

test("rejects stale native fork forms without creating another study", async () => {
  // Given / When
  const response = await submit({ action: "fork", expectedSetupRevisionId: "superseded-setup" })
  // Then
  expect(response.status).toBe(409)
  expect(fixture.storage.counts().studies).toBe(1)
})

test("requires a session, owned study and origin for revision forms", async () => {
  // Given / When
  const anonymous = await fetch(`${fixture.origin}/revisions/study-fixture`)
  const missing = await fetch(`${fixture.origin}/revisions/foreign-study`, { headers: { cookie } })
  const withoutOrigin = await fetch(`${fixture.origin}/revisions/study-fixture`, {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ action: "fork", expectedSetupRevisionId: "setup-ui" }),
  })
  // Then
  expect(anonymous.status).toBe(200)
  expect(missing.status).toBe(404)
  expect(withoutOrigin.status).toBe(403)
  expect(fixture.storage.counts().studies).toBe(1)
})
