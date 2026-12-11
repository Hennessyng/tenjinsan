import { Hono } from "hono"
import { afterEach, expect, it } from "vitest"
import type { AppEnvironment } from "./middleware/access.ts"
import { configureStudySetup } from "./study-setup.ts"
import { managedServerChoice } from "./testing/managed-server-session.ts"
import { sourceViewerFixture } from "./testing/source-viewer-fixture.ts"

const resources: Awaited<ReturnType<typeof sourceViewerFixture>>[] = []
afterEach(async () => {
  for (const fixture of resources.splice(0)) await fixture.close()
})
async function given() {
  const fixture = await sourceViewerFixture({ managedChatGPT: true })
  resources.push(fixture)
  const original = fixture.storage.sources.listStudiesByEdition("edition-fixture")[0]
  if (!original) throw new TypeError("Fixture study missing")
  const fresh = fixture.storage.sources.createStudy({
    id: "zz-selected-study",
    ownerId: original.ownerId,
    editionId: original.editionId,
  })
  fixture.storage.sources.createStudy({
    id: "other-source-study",
    ownerId: original.ownerId,
    editionId: "foreign-edition",
  })
  const headers = { origin: fixture.origin, "content-type": "application/json" }
  return { ...fixture, original, fresh, headers }
}
it("creates and reviews a same-source setup on the explicitly selected fresh study", async () => {
  // Given
  const fixture = await given()
  const selected = await fetch(`${fixture.origin}/api/library-selection`, {
    method: "POST",
    headers: fixture.headers,
    body: JSON.stringify({ studyId: fixture.fresh.id }),
  })
  const cookie = selected.headers.get("set-cookie")?.split(";", 1)[0]
  if (!cookie) throw new TypeError("Selection cookie missing")
  // When
  const response = await fetch(`${fixture.origin}/api/study-setup/revision-fixture`, {
    method: "POST",
    headers: { ...fixture.headers, cookie },
    body: JSON.stringify(managedServerChoice),
  })
  // Then
  expect(response.status).toBe(201)
  const { setupId } = await response.json()
  expect(fixture.storage.sources.getSetup(setupId)?.studyId).toBe(fixture.fresh.id)
  expect(fixture.storage.sources.getLatestSetup(fixture.original.id)).toBeNull()
  const review = await fetch(`${fixture.origin}/api/study-setup/revision-fixture/${setupId}`, {
    headers: { cookie },
  })
  expect(review.status).toBe(200)
  expect((await review.json()).setup.studyId).toBe(fixture.fresh.id)
  expect(fixture.storage.counts()).toMatchObject({ setups: 1, grants: 0, jobs: 0, attempts: 0 })
})

it.each([
  { query: "studyId=zz-selected-study", cookie: "tj_study=zz-selected-study" },
  { query: "studyId=&editionId=edition-fixture", cookie: "tj_study=zz-selected-study" },
  { query: "studyId=missing-study&editionId=edition-fixture", cookie: "" },
  { query: "studyId=other-owner-study&editionId=edition-fixture", cookie: "" },
  { query: "studyId=other-source-study&editionId=foreign-edition", cookie: "" },
  { query: "studyId=zz-selected-study&editionId=foreign-edition", cookie: "" },
  {
    query: "studyId=zz-selected-study&editionId=edition-fixture&studyId=study-fixture",
    cookie: "",
  },
  {
    query: "studyId=zz-selected-study&editionId=edition-fixture",
    cookie: "tj_study=study-fixture",
  },
  { query: "", cookie: "tj_study=stale-study" },
])("refuses unavailable explicit context without falling back: %j", async ({ query, cookie }) => {
  // Given
  const fixture = await given()
  const before = fixture.storage.counts()
  // When
  const response = await fetch(`${fixture.origin}/api/study-setup/revision-fixture?${query}`, {
    method: "POST",
    headers: { ...fixture.headers, cookie },
    body: JSON.stringify(managedServerChoice),
  })
  // Then
  expect(response.status).toBe(404)
  expect(fixture.storage.counts()).toEqual(before)
})

it("rejects an authenticated foreign owner even for an existing study and matching source", async () => {
  // Given
  const fixture = await given()
  const app = new Hono<AppEnvironment>()
  app.use("*", (context, next) => {
    context.set("ownerId", "foreign-request-owner")
    return next()
  })
  configureStudySetup(app, { sources: fixture.storage.sources, storage: fixture.storage })
  const before = fixture.storage.counts()
  // When
  const response = await app.request(
    "http://localhost/api/study-setup/revision-fixture?studyId=zz-selected-study&editionId=edition-fixture",
    {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify(managedServerChoice),
    },
  )
  // Then
  expect(response.status).toBe(404)
  expect(fixture.storage.counts()).toEqual(before)
})

it("carries explicit study and edition through native choices, redirect and review forms", async () => {
  // Given
  const fixture = await given()
  const query = "studyId=zz-selected-study&editionId=edition-fixture"
  const page = await fetch(`${fixture.origin}/sources/revision-fixture/setup?${query}`)
  const action = (await page.text())
    .match(/<form method="post" action="([^"]+)"/)?.[1]
    ?.replaceAll("&amp;", "&")
  if (!action) throw new TypeError("Native form missing")
  // When
  const created = await fetch(`${fixture.origin}${action}`, {
    method: "POST",
    headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(managedServerChoice),
    redirect: "manual",
  })
  // Then
  expect(new URL(action, fixture.origin).searchParams.get("studyId")).toBe(fixture.fresh.id)
  expect(created.status).toBe(303)
  const location = created.headers.get("location")
  if (!location) throw new TypeError("Review redirect missing")
  expect(new URL(location, fixture.origin).searchParams.get("studyId")).toBe(fixture.fresh.id)
  const review = await fetch(`${fixture.origin}${location}`)
  expect(review.status).toBe(200)
  const reviewAction = (await review.text())
    .match(/<form method="post" action="([^"]+)"/)?.[1]
    ?.replaceAll("&amp;", "&")
  expect(new URL(reviewAction ?? "", fixture.origin).searchParams.get("studyId")).toBe(
    fixture.fresh.id,
  )
})

it("refuses cross-study review and decisions without granting or altering the original study", async () => {
  // Given
  const fixture = await given()
  const draft = await fetch(`${fixture.origin}/api/study-setup/revision-fixture`, {
    method: "POST",
    headers: fixture.headers,
    body: JSON.stringify(managedServerChoice),
  })
  expect(draft.status).toBe(201)
  const { setupId } = await draft.json()
  const before = fixture.storage.counts()
  const path = `${fixture.origin}/api/study-setup/revision-fixture/${setupId}?studyId=zz-selected-study&editionId=edition-fixture`
  // When
  const review = await fetch(path)
  const decision = await fetch(path, {
    method: "POST",
    headers: fixture.headers,
    body: JSON.stringify({ decision: "send" }),
  })
  // Then
  expect(review.status).toBe(409)
  expect(decision.status).toBe(409)
  expect(fixture.storage.counts()).toEqual(before)
})

it.each(["revise", "cancel"] as const)(
  "retains selected context on native %s recovery links",
  async (decision) => {
    // Given
    const fixture = await given()
    const query = "studyId=zz-selected-study&editionId=edition-fixture"
    const created = await fetch(`${fixture.origin}/api/study-setup/revision-fixture?${query}`, {
      method: "POST",
      headers: fixture.headers,
      body: JSON.stringify(managedServerChoice),
    })
    expect(created.status).toBe(201)
    const { setupId } = await created.json()
    // When
    const response = await fetch(
      `${fixture.origin}/sources/revision-fixture/setup/${setupId}?${query}`,
      {
        method: "POST",
        headers: { origin: fixture.origin, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ decision }),
        redirect: "manual",
      },
    )
    // Then
    switch (decision) {
      case "revise":
        expect(response.status).toBe(303)
        expect(
          new URL(response.headers.get("location") ?? "", fixture.origin).searchParams.get(
            "studyId",
          ),
        ).toBe(fixture.fresh.id)
        break
      case "cancel": {
        expect(response.status).toBe(200)
        const link = (await response.text())
          .match(/href="([^"]*\/setup\?[^"]+)"/)?.[1]
          ?.replaceAll("&amp;", "&")
        expect(new URL(link ?? "", fixture.origin).searchParams.get("studyId")).toBe(
          fixture.fresh.id,
        )
        break
      }
      default:
        throw new TypeError(`Unknown decision: ${decision satisfies never}`)
    }
    expect(fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
  },
)
