import { createApp } from "@reading-studio/server/app"
import { afterEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { patchFrame } from "../diagnostics/ten35/measure.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

const books: Awaited<ReturnType<typeof persistedSource>>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const book of books.splice(0)) await book.close()
})

async function fixture(side = 8) {
  const bytes = zipFixture([
    ...epubEntries.map(({ name, text }) => ({
      name,
      text: text
        .replace(
          "</body>",
          name === "book/chapter.xhtml" ? '<img src="i.png"/><img src="i.png"/></body>' : "</body>",
        )
        .replace("</manifest>", '<item id="i" href="i.png" media-type="image/png"/></manifest>'),
    })),
    { name: "book/i.png", text: "", bytes: patchFrame(side).png },
  ])
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  books.push(book)
  const { storage, normalization, setup } = book
  const origin = "http://127.0.0.1:8787"
  const app = createApp({
    serverHost: "127.0.0.1",
    reviewStorage: storage,
    sources: storage.sources,
    libraryOwnerId: "owner-1",
    bookMapCapacity: bookFixtureCapacity,
    security: {
      trustedOrigins: [origin],
      trustProxy: false,
      apiBodyBytes: 8192,
      loginBodyBytes: 4096,
      loginRateLimit: { attempts: 5, windowMs: 60000 },
      uploadBodyBytes: 8192,
    },
  })
  const selected = normalization.assets?.map((asset) => {
    if (asset.state !== "unreviewed") throw new TypeError("Synthetic image required")
    return { order: asset.order, digest: asset.digest }
  })
  if (selected?.length !== 2) throw new TypeError("Expected two occurrences")
  const url = `${origin}/api/study-setup/${normalization.id}/${setup.id}/recovery`
  const plan = (change: object = {}) =>
    app.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({
        action: "preflight",
        expected: normalization.id,
        selected,
        ...change,
      }),
    })
  return { plan, storage, setup, selected }
}

it("counts repeated occurrences separately without creating a grant, review or job", async () => {
  const { plan, storage, setup } = await fixture()
  const before = storage.counts()
  const response = await plan()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    scope: "recovery-only",
    dispatch: false,
    accepted: false,
    authorizedAttempts: 0,
    reason: "capacity-unknown",
    minimum: { interpret: 2, check: 2, total: 4 },
    budget: { remaining: 64, shortfall: 0 },
    capability: { ceiling: 32000, inputTokens: null, outputLimit: null, checkBytes: null },
  })
  expect(storage.counts()).toEqual(before)
  expect(storage.knowledge.read("owner-1", setup.id)).toEqual([])
})

it.each([16, 17])("counts shared charges once with %i slots already spent", async (spent) => {
  const { plan, storage } = await fixture()
  vi.spyOn(storage.fullBookConsent, "planning").mockReturnValue({
    spent,
    held: 0,
    unknown: 1,
    pending: 0,
    awaitingOwner: 0,
    usageUnknown: 1,
    activeConsents: 0,
    sourceVersion: 1,
    shared: { total_limit: 20, reserved_total: spent, kind: "live" },
  })
  const response = await plan()
  expect(await response.json()).toMatchObject({
    reason: spent === 16 ? "capacity-unknown" : "over-budget",
    budget: { remaining: 20 - spent, shortfall: spent - 16 },
    authorizedAttempts: 0,
  })
})

it("distinguishes missing ledger data from known inline overflow", async () => {
  const { plan, storage, selected } = await fixture(160)
  expect(await (await plan()).json()).toMatchObject({ reason: "inline-overflow" })
  vi.spyOn(storage.fullBookConsent, "planning").mockReturnValue(null)
  expect(await (await plan({ selected: selected.slice(1) })).json()).toMatchObject({
    reason: "budget-unknown",
    budget: { remaining: null, shortfall: null },
    minimum: { interpret: 1, check: 1, total: 2 },
    capability: { oversized: [2], ceiling: 32000 },
    dispatch: false,
  })
})

it("refuses stale or repeated selections and browser-supplied limits", async () => {
  const { plan, selected } = await fixture()
  const result = z.object({ binding: z.string() }).parse(await (await plan()).json())
  expect((await plan({ binding: result.binding })).status).toBe(200)
  for (const change of [
    { binding: result.binding, selected: selected.slice(1) },
    { expected: "old-revision" },
    { selected: [{ order: 1, digest: "0".repeat(64) }] },
    { selected: selected.concat(selected) },
    { selected: [] },
    { capacity: bookFixtureCapacity },
  ])
    expect((await plan(change)).status).toBe(409)
})

it("rechecks the tighter study budget and invalidates the old snapshot on a hold", async () => {
  const { plan, storage } = await fixture()
  vi.spyOn(storage.liveStudyGuard, "limit").mockReturnValue(3)
  const first = await (await plan()).json()
  expect(first).toMatchObject({ reason: "over-budget", budget: { remaining: 3, shortfall: 1 } })
  const { binding } = z.object({ binding: z.string() }).parse(first)
  vi.spyOn(storage.fullBookConsent, "planning").mockReturnValue({
    spent: 16,
    held: 2,
    pending: 0,
    unknown: 0,
    awaitingOwner: 0,
    usageUnknown: 0,
    activeConsents: 1,
    sourceVersion: 1,
    shared: { total_limit: 20, reserved_total: 15, kind: "live" },
  })
  expect((await plan({ binding })).status).toBe(409)
  expect(await (await plan()).json()).toMatchObject({
    reason: "over-budget",
    budget: { remaining: 2, shortfall: 2, usage: { held: 2, sharedReserved: 15 } },
  })
})
