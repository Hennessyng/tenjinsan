import { BlockId, contentDigest, ResourcePath } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { z } from "zod"
import { buildIndex, passages } from "../../apps/server/src/prose-search.ts"
import { indexCounts } from "../../apps/server/src/sparse-context.ts"
import { client, discoveryApp, library } from "./ten38-library.ts"

it("opens exact zero-context hits without inventing related vectors", async () => {
  const examples = ["Solitary.", "… …。", "２０２６.", "森。", "Echo echo.", "the.", "森。"]
  const book = await library([examples.join(" ")])
  try {
    const post = client(book.storage)
    const app = discoveryApp(book.storage)
    const seen = new Set<string>()
    for (const query of new Set(examples)) {
      const response = await post({ kind: "search", query })
      const hitSchema = z.object({ id: z.string(), context: z.number(), text: z.string() })
      const { hits } = z.object({ hits: z.array(hitSchema) }).parse(await response.json())
      for (const hit of hits.filter((h) => h.text === query)) {
        expect(hit.context).toBe(0)
        seen.add(hit.id)
        const url = `/api/discovery/${book.setup.id}?revision=${book.normalization.id}&passage=${hit.id}`
        const original = await app.request(`http://127.0.0.1:8787${url}`)
        expect(await original.json()).toMatchObject({ span: { originalFragment: query } })
        const related = await post({ kind: "related", id: hit.id, mode: "vector" })
        expect(await related.json()).toMatchObject({ total: 0 })
      }
    }
    expect(seen.size).toBe(examples.length)
  } finally {
    await book.close()
  }
})

it("distinguishes an isolated term from a term with context elsewhere in the book", () => {
  const text = "Isolated. Echo. Echo river."
  const counts = indexCounts()
  const blockId = BlockId.parse("context")
  const resourcePath = ResourcePath.parse("book/context.xhtml")
  const rows = passages([{ text, blockId, resourcePath }], contentDigest(text), counts)
  if (!rows) throw new TypeError("Missing test passages")
  const index = buildIndex(rows, counts)
  expect(index?.[1]?.vector.length).toBeGreaterThan(0)
  expect(counts).toMatchObject({ emptyVectors: 1, emptySingleTerm: 1, emptyNoAssociation: 0 })
})

const size = 3624
const units = 444478
const stations = ["river", "ridge", "delta", "shore", "field", "marsh", "woods", "grove"]

function syntheticBook() {
  return Array.from({ length: size }, (_, n) => {
    const sites = Array.from({ length: 8 }, (_, i) => {
      const tag = (n * 997 + i * 137 + i * n * 23) % 4093
      return `${stations[(tag + i) % stations.length]}${tag}`
    })
    const start = Math.floor((n * units) / size)
    const width = Math.floor(((n + 1) * units) / size) - start
    const sentence = `Survey ${n} records ${sites.join(", ")} near 河口`
    return `${sentence.padEnd(width - 2, "森")}. `
  }).join("")
}

it("keeps every passage and lexical term within the original sparse index limits", () => {
  const text = syntheticBook()
  expect(text.length).toBe(units)
  const resourcePath = ResourcePath.parse("book/synthetic.xhtml")
  const blockId = BlockId.parse("synthetic")
  const counts = indexCounts()
  const rows = passages([{ text, resourcePath, blockId }], contentDigest(text), counts)
  if (!rows) throw new TypeError("Synthetic passage limit")
  expect(rows.length).toBe(size)
  const index = buildIndex(rows, counts)
  expect(counts.pairs).toBeLessThanOrEqual(300000)
  if (!index) throw new TypeError("Synthetic vector limit")
  expect(counts.coordinates).toBeLessThanOrEqual(1000000)
  expect(index.length).toBe(size)
  for (const [i, row] of rows.entries()) {
    const doc = index[i]
    const words: string[] = row.text.toLowerCase().match(/[a-z0-9]+/gu) ?? []
    const ja = row.text.match(/\p{Script=Han}+/u)?.[0] ?? ""
    for (let j = 1; j < ja.length; j++) words.push(ja.slice(j - 1, j + 1))
    if (doc?.id !== row.id || doc.words.join(" ") !== [...new Set(words)].join(" "))
      throw new TypeError("Lost lexical coverage")
    if (!doc.vector.length || doc.vector.length > 16) throw new TypeError("Unexpected sparsity")
  }
  const payload = JSON.stringify(index)
  const bytes = Buffer.byteLength(payload)
  expect(bytes).toBeLessThanOrEqual(8_388_608)
  expect(JSON.stringify(buildIndex(rows)) === payload).toBe(true)
  console.info({ units, ...counts, bytes })
}, 30000)

it("samples dense context across the full passage without losing lexical coverage", () => {
  const terms = Array.from({ length: 260 }, (_, i) => String.fromCharCode(0x4e00 + i)).join("")
  const text = `森林調査記録${terms}河口。`
  const blockId = BlockId.parse("dense")
  const resourcePath = ResourcePath.parse("book/dense.xhtml")
  const counts = indexCounts()
  const rows = passages([{ text, blockId, resourcePath }], contentDigest(text), counts)
  if (!rows) throw new TypeError("Missing dense passage")
  const first = buildIndex(rows, counts)?.[0]
  expect(counts.sampledPairs).toBe(36)
  expect(counts.adjacentPairs).toBeGreaterThan(counts.sampledPairs)
  expect(first?.words.length).toBe(text.length - 2)
  expect(first?.words.at(-1)).toBe("河口")
  expect(first?.vector.length).toBe(16)
  expect(counts.retainedFeatures).toBe(16)
})
