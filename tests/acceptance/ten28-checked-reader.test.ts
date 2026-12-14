import { assertNever } from "@reading-studio/contracts"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { openStorage } from "@reading-studio/storage"
import { afterEach, beforeEach, expect, it } from "vitest"
import { z } from "zod"
import {
  bookFixtureAuthority,
  bookFixtureTurns,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook, inventory, RulesAdapter } from "./ten28-book.ts"
import { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"

const origin = "http://127.0.0.1:8787"
let book: Awaited<ReturnType<typeof importBook>>
beforeEach(async () => {
  book = await importBook()
  expect(book.normalization.coverage).toBe("complete")
  expect(extracted()).toEqual(inventory)
})
afterEach(async () => book.close())

function extracted() {
  return book.normalization.resources.flatMap((resource) => {
    switch (resource.status) {
      case "included":
        return resource.blocks.map((block) => block.text)
      case "excluded":
        return []
      default:
        return assertNever(resource)
    }
  })
}

function app(storage = book.storage) {
  return createProductionApplication({
    storage,
    privateRoot: book.privateDataRoot,
    config: {
      databasePath: book.databasePath,
      host: "127.0.0.1",
      port: 8787,
      trustedOrigins: [origin],
      trustProxy: false,
    },
  })
}
async function run(adapter = new RulesAdapter(), passages = extracted()) {
  if (JSON.stringify(passages) !== JSON.stringify(inventory))
    throw new TypeError("Synthetic inventory mismatch")
  const result = await exerciseNormalV4(book, adapter)
  if (result.kind !== "processed") throw new TypeError("Expected admitted synthetic plan")
  const url = `${origin}/api/checked-summaries/${book.normalization.id}/${result.setup.id}`
  return { ...result, adapter, url }
}

it("maps the full ordered inventory before synthesis and checks all originals", async () => {
  // Given the imported four-part book, when the strict worker finishes
  const { adapter, analysis, native } = await run()
  // Then
  const parts = analysis.wholeBook?.parts ?? []
  expect(parts).toHaveLength(4)
  expect(adapter.mapped.map((p) => p.text)).toEqual(inventory)
  expect(adapter.mapped.map(({ text, ...range }) => range)).toEqual(parts.flatMap((p) => p.ranges))
  expect(adapter.stages.slice(0, 5)).toEqual([
    ...inventory.map(() => "chapter-map"),
    "book-synthesis",
  ])
  expect(adapter.synthesisParts).toEqual(parts.map((p) => p.id))
  expect(adapter.checkedWindows).toEqual(inventory)
  expect(native).toHaveLength(adapter.stages.length)
}, 30000)

it("stops the offline harness before consent when the inventory loses the middle", async () => {
  // Given
  const damaged = extracted().filter((_, index) => index !== 1)
  // When / Then
  await expect(run(new RulesAdapter(), damaged)).rejects.toThrow("Synthetic inventory mismatch")
  expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
})

it.each(["middle", "interrupt"] as const)(
  "withholds synthesis on %s loss",
  async (scenario) => {
    // Given one missing completion, when processing settles
    const { analysis, adapter, jobs, url } = await run(new RulesAdapter(scenario))
    // Then
    expect(analysis.wholeBook?.phase).toBe("blocked")
    expect(analysis.wholeBook?.synthesis).toBeNull()
    expect(adapter.stages).not.toContain("book-synthesis")
    expect(jobs.every((job) => analysis.wholeBook?.parts.some((p) => p.id === job.id))).toBe(true)
    expect(analysis.wholeBook?.parts[scenario === "middle" ? 1 : 3]?.status).toBe(
      scenario === "middle" ? "transmitted" : "uncertain",
    )
    expect((await app().request(url)).status).toBe(409)
  },
  30000,
)

it("returns only the checked reversal with its original evidence", async () => {
  // Given
  const { analysis, url, setup } = await run()
  expect(analysis.status).toBe("successful")
  // When
  const res = await app().request(url)
  // Then
  expect(res.status).toBe(200)
  expect(res.headers.get("cache-control")).toContain("no-store")
  const findings = analysis.wholeBook?.synthesis
  expect(findings?.thesis[0]?.text).toBe("Use BLUE inland and GREEN on the coast.")
  expect(findings?.thesis[0]?.sources.map((s) => s.originalFragment)).toEqual(inventory)
  expect(await res.json()).toEqual({
    setupId: setup.id,
    normalizationId: book.normalization.id,
    analysisId: analysis.id,
    partCount: 4,
    findings: [...(findings?.thesis ?? []), ...(findings?.progression ?? [])],
  })
}, 30000)

it("blocks a RED conclusion contradicted by the final original", async () => {
  // Given
  const { analysis, url } = await run(new RulesAdapter("wrong"))
  const thesis = analysis.wholeBook?.synthesis?.thesis[0]
  expect(thesis?.text).toBe("Use RED inland and GREEN on the coast.")
  const decisions = analysis.wholeBook?.batched?.receipts.flatMap((r) => r.output.decisions)
  expect(decisions).toContainEqual(
    expect.objectContaining({ id: thesis?.id, verdict: "contradicted" }),
  )
  // When
  const res = await app().request(url)
  // Then
  expect(analysis.status).toBe("partial")
  expect(res.status).toBe(409)
  expect(await res.json()).toEqual({ error: "checked-summary-unavailable" })
}, 30000)

it("refuses strict Send without capacity", async () => {
  // Given
  bookFixtureAuthority(book)
  const server = app()
  const path = `${origin}/api/study-setup/${book.normalization.id}`
  const post = (url: string, body: unknown) =>
    server.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const draft = await post(path, { provider: "chatgpt-subscription", model: "study-model" })
  const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
  // When
  const sent = await post(`${path}/${setupId}`, { decision: "send" })
  // Then
  expect(sent.status).toBe(422)
  expect(await sent.json()).toMatchObject({ coverage: { reason: "capacity-unknown" } })
  expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  expect(bookFixtureTurns(book)).toEqual([])
})

it("reopens identical checked findings without new work", async () => {
  // Given
  const { url } = await run()
  const before = book.storage.counts()
  const turns = bookFixtureTurns(book)
  const saved = await app().request(url)
  expect(saved.status).toBe(200)
  const storage = openStorage({
    databasePath: book.databasePath,
    privateDataRoot: book.privateDataRoot,
  })
  try {
    // When
    const reopened = await app(storage).request(url)
    // Then
    expect(reopened.status).toBe(200)
    expect(await reopened.text()).toEqual(await saved.text())
    expect(storage.counts()).toEqual(before)
    expect(bookFixtureTurns(book)).toEqual(turns)
  } finally {
    storage.close()
  }
}, 30000)
