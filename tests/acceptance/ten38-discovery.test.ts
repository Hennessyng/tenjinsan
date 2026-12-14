import { Digest } from "@reading-studio/contracts"
import { captureLibrary, deleteLibraryItem, openStorage } from "@reading-studio/storage"
import { expect, it, vi } from "vitest"
import { z } from "zod"
import { restoreLibrary } from "../../packages/storage/src/backup.ts"
import {
  cleanupLibraries,
  library as destinationLibrary,
} from "../../packages/storage/tests/backup-fixture.ts"
import { client, library, texts } from "./ten38-library.ts"

const search = { kind: "search", query: "shelter" }

it("distinguishes a busy index from an unavailable one and backs off repeated failures", async () => {
  const book = await library(["Shelter. ".repeat(4100)])
  try {
    const post = client(book.storage)
    const { sources, proseIndexes } = book.storage
    sources.createStudy({ id: "second", editionId: book.setup.editionId, ownerId: "owner-1" })
    const other = sources.appendSetup({
      parentRevisionId: null,
      record: { ...book.setup, id: "second-setup", studyId: "second" },
    })
    const load = vi.spyOn(proseIndexes, "load")
    const [failed, busy] = await Promise.all([post(search), post(search, other.id)])
    expect(failed.status).toBe(503)
    expect(await busy.json()).toEqual({ error: "local-index-busy" })
    expect(await (await post(search)).json()).toEqual({ error: "local-index-unavailable" })
    expect(load).toHaveBeenCalledTimes(1)
  } finally {
    await book.close()
  }
}, 30000)

it("retains complete sentence anchors and never proposes a split tail as a claim", async () => {
  const long = `${"x".repeat(512)}Rain supports cover. Shelter means refuge. 避難所とは安全な場所。`
  const book = await library([long])
  try {
    const post = client(book.storage)
    const response = await post({ kind: "graph" })
    expect(await response.json()).toMatchObject({
      edges: [
        { from: "Shelter", type: "defines", evidence: { start: long.indexOf("Shelter") } },
        { from: "避難所", type: "defines", evidence: { end: long.length } },
      ],
    })
    const hit = results.parse(await (await post(search)).json())
    expect(hit.hits[0]?.text).toBe("Shelter means refuge.")
  } finally {
    await book.close()
  }
})

it("serves other work while indexing dense prose and avoids a second cache parse", async () => {
  const book = await library(["Shelter protects people near water. ".repeat(900)])
  try {
    const post = client(book.storage)
    const load = vi.spyOn(book.storage.proseIndexes, "load")
    let ticks = 0
    const started = performance.now()
    const timer = setInterval(() => ticks++, 1)
    const cold = await Promise.resolve(post(search)).finally(() => clearInterval(timer))
    expect(cold.status).toBe(200)
    expect(ticks).toBeGreaterThan(0)
    const initial = results.parse(await cold.json())
    const indexed = performance.now()
    const warm = await post(search)
    expect(results.parse(await warm.json())).toEqual(initial)
    expect(load).toHaveBeenCalledTimes(1)
    const finished = performance.now()
    const cache = book.storage.proseIndexes.load(book.setup.id, initial.index)
    expect(cache).toHaveLength(900)
    const bytes = Buffer.byteLength(JSON.stringify(cache))
    expect(bytes).toBeLessThanOrEqual(8_388_608)
    console.info("Synthetic 900 sentences", {
      bytes,
      coldMs: Math.round(indexed - started),
      warmMs: Math.round(finished - indexed),
      ticks,
    })
  } finally {
    await book.close()
  }
}, 30000)
const results = z.object({
  index: Digest,
  hits: z.array(
    z.object({ id: z.string(), text: z.string(), lexical: z.number(), context: z.number() }),
  ),
})

it("persists book-local context vectors, separates lexical hits and reopens without building", async () => {
  const book = await library()
  try {
    const post = client(book.storage)
    const cold = await post(search)
    expect(cold.status).toBe(200)
    expect(cold.headers.get("cache-control")).toContain("no-store")
    const data: unknown = await cold.json()
    expect(data).toMatchObject({ reused: false, readingCredit: false, coverage: "complete" })
    const first = results.parse(data)
    expect(first.hits[0]?.text).toBe(texts[1])
    expect(first.hits.some((h) => h.text === texts[2] && !h.lexical && h.context > 0)).toBe(true)
    const other = openStorage({
      databasePath: book.databasePath,
      privateDataRoot: book.privateDataRoot,
    })
    try {
      const again = client(other)
      expect(await (await again(search)).json()).toMatchObject({ ...first, reused: true })
      const japanese = results.parse(await (await again({ ...search, query: "避難所" })).json())
      expect(japanese.hits[0]?.text).toBe(texts[3])
      const id = first.hits[0]?.id
      const related = results.parse(await (await again({ kind: "related", id })).json())
      expect(related.hits.some((h) => h.text === texts[2])).toBe(true)
      expect(related.hits.every((h) => h.id !== id)).toBe(true)
      expect(other.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0, answers: 0 })
    } finally {
      other.close()
    }
  } finally {
    await book.close()
  }
})

it("links only explicit definition candidates to their exact original spans", async () => {
  const book = await library()
  try {
    const response = await client(book.storage)({ kind: "graph" })
    expect(response.status).toBe(200)
    const records = book.storage.knowledge.read("owner-1", book.setup.id)
    expect(records).toMatchObject([
      { kind: "graph", accepted: false, edges: [{ type: "defines" }, { type: "defines" }] },
    ])
    const destination = destinationLibrary("new-owner")
    const paths = { databasePath: book.databasePath, privateDataRoot: book.privateDataRoot }
    restoreLibrary(destination, captureLibrary(paths))
    const restored = openStorage(destination)
    try {
      expect(restored.knowledge.read("new-owner", book.setup.id)).toEqual(records)
      expect(restored.knowledge.read("owner-1", book.setup.id)).toBeNull()
      expect(restored.counts().grants).toBe(0)
    } finally {
      restored.close()
      cleanupLibraries()
    }
    expect(await response.json()).toMatchObject({
      accepted: false,
      edges: [
        { from: "Shelter", type: "defines", to: "safe refuge", evidence: { text: texts[1] } },
        { from: "避難所", type: "defines", to: "安全な場所", evidence: { text: texts[3] } },
      ],
    })
  } finally {
    await book.close()
  }
})

it("denies foreign owners, stale scope and removed projects without leaking query data", async () => {
  const book = await library()
  try {
    const post = client(book.storage)
    const original = results.parse(await (await post(search)).json())
    const foreign = await client(
      book.storage,
      "other-owner",
    )({ ...search, query: "private-canary" })
    expect(foreign.status).toBe(404)
    expect(await foreign.text()).not.toContain("private-canary")
    const { selected } = book.setup.analysis.scope
    const next = book.storage.sources.appendSetup({
      record: {
        ...book.setup,
        id: "changed-scope",
        analysis: {
          ...book.setup.analysis,
          processing: undefined,
          analysisPromptVersion: "analysis-1",
          analysisSchemaVersion: "analysis-1",
          scope: { kind: "partial", selected: selected.slice(0, 1), exclusions: selected.slice(1) },
        },
      },
      parentRevisionId: book.setup.id,
    })
    expect((await post(search)).status).toBe(409)
    const narrowed: unknown = await (await post(search, next.id)).json()
    expect(narrowed).toMatchObject({
      coverage: "partial",
      reused: false,
      hits: [{ text: texts[0] }],
    })
    const current = results.parse(narrowed)
    expect(current.index).not.toBe(original.index)
    const stale = await post({ kind: "related", id: original.hits[0]?.id }, next.id)
    expect(stale.status).toBe(404)
    expect(book.storage.proseIndexes.load(next.id, current.index)).not.toBeNull()
    deleteLibraryItem(
      { databasePath: book.databasePath, privateDataRoot: book.privateDataRoot },
      { kind: "project", id: book.setup.studyId },
    )
    expect((await post(search, next.id)).status).toBe(404)
    expect(book.storage.proseIndexes.load(next.id, current.index)).toBeNull()
    expect(book.storage.proseIndexes.load(book.setup.id, original.index)).toBeNull()
  } finally {
    await book.close()
  }
})
