import { expect, it } from "vitest"
import { z } from "zod"
import { client, discoveryApp, library } from "./ten38-library.ts"
import { inspectAnswerableClass } from "./ten41-retrieval.ts"

const page = z.object({
  hits: z.array(z.object({ id: z.string(), text: z.string(), start: z.number() })),
  next: z.number().nullable(),
  total: z.number(),
})
const english = "Shelter means a refuge."
const japanese = "避難所とは安全な場所。"
const exception = "ただし避難所は夜間に閉まる。"
const limit = "Shelter is unavailable except in daylight."
const mentions = Array.from({ length: 35 }, (_, i) => `Shelter appears in entry ${i}.`)
const source = [...mentions, "Shelter (避難所).", english, japanese, exception, limit].join(" ")

it.each(["Tidal range appears in the log.", "Tidal range varies except at slack water."])(
  "ranks an embedded definition above %s",
  async (mention) => {
    const definition = "The term tidal range means the difference between high and low water."
    const book = await library([mention, definition])
    try {
      const response = await client(book.storage)({ kind: "search", query: "tidal range" })
      const { hits } = page.parse(await response.json())
      expect(hits[0]?.text).toBe(definition)
      expect(hits[1]?.text).toBe(mention)
    } finally {
      await book.close()
    }
  },
)

it("keeps a pasted passage ahead of incidental caveats in hybrid search", async () => {
  const exact = "Morning bells signal arrival."
  const book = await library([
    ...Array.from({ length: 25 }, (_, i) => `Morning bells never signal arrival near pier ${i}.`),
    exact,
  ])
  try {
    const response = await client(book.storage)({ kind: "search", query: exact })
    expect(page.parse(await response.json()).hits[0]?.text).toBe(exact)
  } finally {
    await book.close()
  }
})

it("walks the whole ranking without duplicate IDs and keeps related exceptions visible", async () => {
  const book = await library([source])
  try {
    const post = client(book.storage)
    const query = { kind: "search", query: "shelter" }
    const first = page.parse(await (await post(query)).json())
    expect(first.total).toBe(40)
    expect(first.hits[0]?.text).toBe(english)
    const rest = page.parse(await (await post({ ...query, offset: first.next })).json())
    expect(rest.next).toBeNull()
    const hits = [...first.hits, ...rest.hits]
    expect(new Set(hits.map((hit) => hit.id)).size).toBe(40)
    for (const hit of hits)
      expect(source.slice(hit.start, hit.start + hit.text.length)).toBe(hit.text)
    const related = await post({ kind: "related", id: first.hits[0]?.id })
    const evidence = page
      .parse(await related.json())
      .hits.slice(0, 5)
      .map((hit) => hit.text)
    expect(evidence).toContain(exception)
    expect(evidence).toContain(limit)
    expect(evidence).not.toContain(english)
    const id = rest.hits.at(-1)?.id
    const path = `/api/discovery/${book.setup.id}?revision=${book.normalization.id}&passage=${id}`
    const app = discoveryApp(book.storage)
    const url = `http://127.0.0.1:8787${path}`
    expect(await (await app.request(url)).json()).toMatchObject({
      span: { originalFragment: rest.hits.at(-1)?.text, start: rest.hits.at(-1)?.start },
    })
    expect((await discoveryApp(book.storage, "foreign").request(url)).status).toBe(404)
    expect((await app.request(`${url}0`)).status).toBe(400)
    book.storage.sources.appendSetup({
      record: { ...book.setup, id: "new-setup" },
      parentRevisionId: book.setup.id,
    })
    expect((await app.request(url)).status).toBe(409)
  } finally {
    await book.close()
  }
})

it("compares actual keyword, vector and hybrid top fives on the same two keyed queries", async () => {
  const book = await library([source])
  try {
    const post = client(book.storage)
    const keys = new Map([
      ["shelter", { relevant: new Set([japanese, exception]), required: new Set([exception]) }],
      ["避難所", { relevant: new Set([english, limit]), required: new Set([limit]) }],
    ])
    for (const mode of ["lexical", "vector", "hybrid"]) {
      const rankings = new Map<string, string[]>()
      for (const query of keys.keys()) {
        const response = await post({ kind: "search", query, mode })
        expect(response.status).toBe(200)
        const result = page.parse(await response.json())
        rankings.set(
          query,
          result.hits.map((hit) => hit.text),
        )
      }
      const scores = inspectAnswerableClass(keys, rankings)?.map((row) => row.recall5)
      console.info("Synthetic cross-language recall@5 EN→JA, JA→EN", mode, scores)
      if (mode === "hybrid") expect(scores).toEqual([1, 1])
      if (mode === "lexical") expect(scores).toEqual([0, 0])
    }
  } finally {
    await book.close()
  }
})

it("does not turn reported wording, negation or similarity into author claims", async () => {
  const book = await library([
    "The critic says heat supports rest. No evidence supports rest. Heat does not cause sleep. Heat supports rest.",
    "Ada argues heat supports rest. A supports B and contradicts C. A supports B supports C. 'Heat supports rest.'",
    "Heat possibly supports rest. He supports them. Rain supports rain. Rain supports snow?",
    "田中によれば雨とは水。雨とは水とは液体。雨とは水かもしれない。",
  ])
  try {
    const post = client(book.storage)
    expect(await (await post({ kind: "graph" })).json()).toMatchObject({
      accepted: false,
      attribution: "unverified",
      edges: [{ from: "Heat", type: "supports", to: "rest", layer: "source-pattern" }],
    })
    expect(book.storage.knowledge.read("owner-1", book.setup.id)).toMatchObject([
      {
        kind: "graph",
        accepted: false,
        dispatch: false,
        edges: [{ type: "supports", evidence: { text: "Heat supports rest." } }],
      },
    ])
    const reported = page.parse(await (await post({ kind: "search", query: "Ada" })).json())
    expect(reported.hits[0]?.text).toBe("Ada argues heat supports rest.")
    expect(page.parse(await (await post({ kind: "search", query: "潮汐" })).json()).total).toBe(0)
  } finally {
    await book.close()
  }
})
