import { wholeBookFeasibility } from "@reading-studio/generation"
import { afterEach, expect, it, vi } from "vitest"
import { preparationInventory } from "../../apps/server/src/preparation-inventory.ts"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { readingProgress } from "../../packages/generation/src/reading-progress.ts"
import * as txt from "../../packages/ingestion/src/normalize-txt.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { importBook } from "./ten28-book.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

it("distinguishes extracted text from a smaller review and refuses a mismatched ready plan", async () => {
  const book = await importBook()
  try {
    const { setup, normalization } = book
    const selected = setup.analysis.scope.selected.slice(0, 1)
    const first = normalization.resources[0]
    if (first?.status !== "included") throw new TypeError("Missing first unit")
    const ranges = first.blocks.map(({ id, text }) => ({
      resourcePath: first.path,
      blockId: id,
      start: 0,
      end: text.length,
    }))
    const included = ranges.reduce((sum, range) => sum + range.end, 0)
    const blocked = await wholeBookFeasibility({ setup, normalization, cap: 64, used: 0 })
    const report = preparationInventory(normalization, blocked, selected)
    expect(report?.includedUnits).toBe(included)
    expect(report?.recoveredUnits).toBeGreaterThan(included)
    const ready = await wholeBookFeasibility({
      setup,
      normalization,
      capacity: bookFixtureCapacity,
      cap: 64,
      used: 0,
    })
    expect(preparationInventory(normalization, ready, selected)).toBeNull()
    const parts = [{ ranges, attempts: [], status: "unsent" }] as const
    expect(readingProgress(normalization, { parts }, selected)).toMatchObject({
      recovered: report?.recoveredUnits,
      included,
      planned: included,
      transmitted: 0,
    })
  } finally {
    await book.close()
  }
})

it.each(["missing", "svg"] as const)("maps %s before planning", async (variant) => {
  const book = await importBook(variant)
  try {
    const { setup, normalization } = book
    const plan = await wholeBookFeasibility({ setup, normalization, cap: 64, used: 0 })
    const report = preparationInventory(normalization, plan)
    expect(report).toMatchObject({
      sourceUnits: 5,
      extractedUnits: 4,
      recovery: [{ unit: 2, omission: 1 }],
      blocks: [
        { unit: 1, section: 1, block: 1 },
        { unit: 3, section: 2, block: 1 },
        { unit: 4, section: 3, block: 1 },
        { unit: 5, section: 4, block: 1 },
      ],
      plannedUnits: 0,
    })
    expect(JSON.stringify(report)).not.toMatch(/book\/|\.xhtml|[a-f0-9]{64}/u)
  } finally {
    await book.close()
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

it("rejects duplicated, reversed and incomplete primary plans before consent", async () => {
  const book = await importBook()
  try {
    const { setup, normalization } = book
    const plan = await wholeBookFeasibility({
      setup,
      normalization,
      capacity: bookFixtureCapacity,
      cap: 64,
      used: 0,
    })
    if (plan.kind !== "ready") throw new TypeError("Missing test plan")
    const windows = plan.windows
    for (const invalid of [[...windows, ...windows], [...windows].reverse(), windows.slice(1)])
      expect(preparationInventory(normalization, { ...plan, windows: invalid })).toBeNull()
  } finally {
    await book.close()
  }
})

it("keeps changed extractions of the same bytes distinct even with the same reason", async () => {
  const bytes = Buffer.from("first\nsecond\nthird")
  const normalize = txt.normalizeTxt
  let replacement = "SECOND"
  vi.spyOn(txt, "normalizeTxt").mockImplementation((data) => {
    const source = normalize(data)
    return {
      ...source,
      chapters: source.chapters.map((chapter) => ({
        ...chapter,
        blocks: chapter.blocks.map((b) => ({ ...b, text: b.text.replace("second", replacement) })),
      })),
    }
  })
  const first = await extract(bytes, "txt")
  replacement = "Second"
  const second = await extract(bytes, "txt")
  expect(second.normalization.omissions).toMatchObject([{ reason: "changed-content" }])
  expect(second.normalization.id).not.toBe(first.normalization.id)
})

it("separates changed heading structure even when the text matches", async () => {
  const bytes = Buffer.from("Front\nBody")
  const first = await extract(bytes, "txt")
  const normalize = txt.normalizeTxt
  vi.spyOn(txt, "normalizeTxt").mockImplementation((data) => {
    const source = normalize(data)
    return {
      ...source,
      chapters: source.chapters.map((chapter) => ({
        ...chapter,
        blocks: chapter.blocks.map((block) => ({ ...block, heading: 1 })),
      })),
    }
  })
  const changed = await extract(bytes, "txt")
  expect(changed.normalization.id).not.toBe(first.normalization.id)
})

it("retains an inferred opening and nested heading ancestry across resource boundaries", async () => {
  const bytes = zipFixture([
    ...epubEntries.filter((e) => e.name === "mimetype" || e.name === "META-INF/container.xml"),
    {
      name: "book/package.opf",
      text: `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
        <item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
        <item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>
        </manifest><spine><itemref idref="a"/><itemref idref="b" linear="no"/></spine></package>`,
    },
    {
      name: "book/a.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Preface</p><h1>本文</h1><h2>References</h2></body></html>`,
    },
    {
      name: "book/b.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>補遺 𠮷</p></body></html>`,
    },
  ])
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  try {
    const source = book.normalization
    const plan = await wholeBookFeasibility({
      setup: book.setup,
      normalization: source,
      capacity: bookFixtureCapacity,
      cap: 64,
      used: 0,
    })
    expect(preparationInventory(source, plan)).toMatchObject({
      sections: [
        { provenance: "inferred", level: null, parent: null },
        { provenance: "heading", level: 1, parent: null },
        { provenance: "heading", level: 2, parent: 2 },
      ],
      ranges: [{ section: 1 }, { section: 2 }, { section: 3 }, { section: 3 }],
    })
  } finally {
    await book.close()
  }
})
