import { assertNever } from "@reading-studio/contracts"
import { wholeBookFeasibility } from "@reading-studio/generation"
import { afterEach, expect, it, vi } from "vitest"
import { localComparison } from "../../apps/server/src/local-comparison.ts"
import { preparationInventory } from "../../apps/server/src/preparation-inventory.ts"
import { preparationReview } from "../../apps/server/src/study-preparation.ts"
import {
  bookFixtureCapacity,
  bookFixtureTurns,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import * as epub from "../../packages/ingestion/src/normalize.ts"
import * as docx from "../../packages/ingestion/src/normalize-docx.ts"
import * as pdf from "../../packages/ingestion/src/normalize-pdf.ts"
import * as txt from "../../packages/ingestion/src/normalize-txt.ts"
import { importBook } from "./ten28-book.ts"
import { corpus, extract, formats, render } from "./ten29/corpus-support.ts"
import inventory from "./ten29/inventory.json"
import { persistedSource } from "./ten29/persisted-source.ts"
import { checkRemaining } from "./ten32-remaining.ts"
import { discoveryApp } from "./ten38-library.ts"

afterEach(() => {
  vi.restoreAllMocks()
})

it.each(["epub", "docx"] as const)("flags a merged word boundary in %s", async (format) => {
  const parts = ["now here", "二", "三", "四"].map((text, i) => ({ id: String(i), text }))
  const bytes = await render({ id: "words", parts }, format)
  expect((await extract(bytes, format)).normalization.coverage).toBe("complete")
  if (format === "epub") {
    const original = epub.normalizeEpub
    vi.spyOn(epub, "normalizeEpub").mockImplementation(async (file) => {
      const source = await original(file)
      return {
        ...source,
        chapters: source.chapters.map((c) => ({
          ...c,
          blocks: c.blocks.map((b) => ({ ...b, text: b.text.replace("now here", "nowhere") })),
        })),
      }
    })
  } else {
    const original = docx.normalizeDocx
    vi.spyOn(docx, "normalizeDocx").mockImplementation(async (file) => {
      const source = await original(file)
      return {
        ...source,
        chapters: source.chapters.map((c) => ({
          ...c,
          blocks: c.blocks.map((b) => ({ ...b, text: b.text.replace("now here", "nowhere") })),
        })),
      }
    })
  }
  const { normalization } = await extract(bytes, format)
  expect(normalization.coverage).toBe("partial")
  expect(normalization.omissions).toMatchObject([{ reason: "missing-content" }])
})

it("compares extracted text on the ordinary Setup response without route capacity", async () => {
  const book = await importBook("image")
  try {
    const app = discoveryApp(book.storage)
    const url = `http://127.0.0.1:8787/api/study-setup/${book.normalization.id}`
    const expected = {
      dispatch: false,
      coverage: "partial",
      omissions: 1,
      images: 1,
      groups: 4,
      separate: { windows: 4, attempts: 40, shortfall: 0 },
      combined: { windows: 1, attempts: 22, shortfall: 0 },
    }
    for (const path of [url, `${url}/${book.setup.id}`]) {
      const response = await app.request(path)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ comparison: expected })
    }
    const reviewed = await app.request(`${url}/${book.setup.id}`)
    expect(await reviewed.json()).toMatchObject({
      comparison: {
        usage: { spent: 0, held: 0, headroom: 64 },
        envelopes: {
          map: { count: 4, max: expect.any(Number), repairMax: expect.any(Number) },
          transport: null,
        },
      },
    })
    const denied = await discoveryApp(book.storage, "other-owner").request(url)
    expect(denied.status).toBe(404)
    const send = await app.request(`${url}/${book.setup.id}`, {
      method: "POST",
      headers: { origin: "http://127.0.0.1:8787", "content-type": "application/json" },
      body: JSON.stringify({ decision: "send" }),
    })
    expect(send.status).toBe(422)
    expect(await send.json()).toMatchObject({ coverage: { transmission: "not-sent" } })
    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    expect(bookFixtureTurns(book)).toEqual([])
  } finally {
    await book.close()
  }
})

it("blocks unmapped inventory rather than throwing or dropping a source", async () => {
  const book = await importBook()
  try {
    const plan = await wholeBookFeasibility({
      setup: book.setup,
      normalization: book.normalization,
      capacity: bookFixtureCapacity,
      cap: 64,
      used: 0,
    })
    if (plan.kind !== "ready") throw new TypeError("Missing synthetic plan")
    const stale = { ...book.normalization, resources: book.normalization.resources.slice(1) }
    expect(preparationInventory(stale, plan)).toBeNull()
  } finally {
    await book.close()
  }
})

it("counts escaped UTF-8 once and refuses oversized estimates without a partial total", async () => {
  const book = await importBook()
  try {
    const source = book.normalization
    const first = source.resources[0]
    if (first?.status !== "included") throw new TypeError("Missing example")
    const measure = (text: string) =>
      localComparison({
        ...source,
        resources: [{ ...first, blocks: first.blocks.map((block) => ({ ...block, text })) }],
      })
    expect(measure('森"'.repeat(60_000))).toMatchObject({
      bytes: 300_000,
      combined: { windows: 10, attempts: 76, shortfall: 12 },
    })
    const large = measure("x".repeat(2_097_153))
    expect(large.kind).toBe("unavailable")
    expect(large).not.toHaveProperty("combined")
  } finally {
    await book.close()
  }
})

it.each(formats)("keeps the missing middle visible before planning %s", async (format) => {
  const family = corpus.find((item) => item.id === "reversal")
  if (!family) throw new TypeError("Missing reversal fixture")
  const bytes = await render(family, format)
  switch (format) {
    case "epub": {
      const original = epub.normalizeEpub
      vi.spyOn(epub, "normalizeEpub").mockImplementation(async (file) => {
        const source = await original(file)
        return { ...source, chapters: source.chapters.filter((_, i) => i !== 1) }
      })
      break
    }
    case "pdf": {
      const original = pdf.normalizePdf
      vi.spyOn(pdf, "normalizePdf").mockImplementation(async (data) => {
        const source = await original(data)
        return { ...source, chapters: source.chapters.filter((_, i) => i !== 1) }
      })
      break
    }
    case "docx": {
      const original = docx.normalizeDocx
      vi.spyOn(docx, "normalizeDocx").mockImplementation(async (file) => {
        const source = await original(file)
        return {
          ...source,
          chapters: source.chapters.map((chapter) => ({
            ...chapter,
            blocks: chapter.blocks.filter((_, i) => i !== 1),
          })),
        }
      })
      break
    }
    case "txt": {
      const original = txt.normalizeTxt
      vi.spyOn(txt, "normalizeTxt").mockImplementation((data) => {
        const source = original(data)
        return {
          ...source,
          chapters: source.chapters.map((chapter) => ({
            ...chapter,
            blocks: chapter.blocks.map((block) => ({
              ...block,
              text: block.text.replace(`${inventory.reversal[1]}\n`, ""),
            })),
          })),
        }
      })
      break
    }
    default:
      assertNever(format)
  }

  const { normalization } = await extract(bytes, format)

  const remaining = normalization.resources.flatMap((resource) =>
    resource.status === "included" ? resource.blocks.map((block) => block.text) : [],
  )
  expect(remaining.join(" ").replace(/\s+/gu, " ").trim()).toBe(
    inventory.reversal.filter((_, i) => i !== 1).join(" "),
  )
  checkRemaining(normalization, format)
  expect(normalization.coverage).toBe("partial")
  expect(normalization.omissions).toMatchObject([{ reason: "missing-content" }])
})

it("maps image loss to its source unit without granting or dispatching", async () => {
  const book = await importBook("image")
  try {
    const options = { sources: book.storage.sources, bookMapCapacity: bookFixtureCapacity }
    const review = await preparationReview(options, book.setup, book.normalization)

    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    expect(bookFixtureTurns(book)).toEqual([])
    expect(review).toMatchObject({
      inventory: {
        sourceUnits: 4,
        textBlocks: 4,
        auditSections: 4,
        recovery: [{ unit: 1, omission: 1 }],
        ranges: [
          { unit: 1, section: 1, window: 1, group: 1 },
          { unit: 2, section: 2, window: 2, group: 2 },
          { unit: 3, section: 3, window: 3, group: 3 },
          { unit: 4, section: 4, window: 4, group: 4 },
        ],
      },
    })
  } finally {
    await book.close()
  }
})

it("reconstructs unheaded EN/JA across resources without treating each as a section", async () => {
  const texts = ["Preface 𠮷", "本文 🐋", "References 注", "補遺: 例外"]
  const parts = texts.map((text, i) => ({ text, id: String(i) }))
  const bytes = await render({ id: "mixed", parts }, "epub")
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  try {
    const options = { sources: book.storage.sources, bookMapCapacity: bookFixtureCapacity }
    const review = await preparationReview(options, book.setup, book.normalization)
    const evidence = review?.inventory
    if (!evidence) throw new TypeError("Missing inventory")

    expect(evidence.sourceUnits).toBe(4)
    expect(evidence.auditSections).toBe(1)
    expect(evidence.plannedUnits).toBe(texts.join("").length)
    expect(evidence.includedUnits).toBe(evidence.plannedUnits)
    expect(
      evidence.ranges.map(({ unit, block, start, end }) => {
        const resource = book.normalization.resources[unit - 1]
        if (resource?.status !== "included") throw new TypeError("Missing mapped resource")
        return resource.blocks[block - 1]?.text.slice(start, end)
      }),
    ).toEqual(texts)
  } finally {
    await book.close()
  }
})
