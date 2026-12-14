import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  BATCHED_VERIFICATION_VERSION,
  StudySetupRevision,
  VERIFICATION_ROOM_PREPROCESSING_VERSION,
} from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { z } from "zod"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { headingPreview } from "../../packages/generation/src/heading-preview.ts"
import { readPackedOffline } from "../../packages/generation/src/packed-reading.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { importBook, inventory } from "./ten28-book.ts"
import { extract } from "./ten29/corpus-support.ts"
import { evidenceDirectory } from "./ten29/evidence.ts"
import { persistedSource } from "./ten29/persisted-source.ts"
import { wirePayload } from "./ten29/processing-evidence.ts"
import { exerciseHierarchy } from "./ten36-hierarchy.ts"

function draft(book: Awaited<ReturnType<typeof persistedSource>>) {
  const setup = StudySetupRevision.parse({
    ...book.setup,
    analysis: {
      ...book.setup.analysis,
      processing: {
        ...book.setup.analysis.processing,
        plan: undefined,
        preprocessingVersion: VERIFICATION_ROOM_PREPROCESSING_VERSION,
        synthesisVersion: BATCHED_VERIFICATION_VERSION,
      },
    },
  })
  return {
    setup,
    normalization: book.normalization,
    capacity: bookFixtureCapacity,
    cap: 64,
    used: 0,
  }
}

async function denseBook() {
  const sections = Array.from({ length: 8 }, (_, i) => ({
    heading: `Section ${i} 例外`,
    text: `${"日本語𠮷 not 🐋. ".repeat(400)}終`,
  }))
  const body = sections.map(({ heading, text }) => `<h1>${heading}</h1><p>${text}</p>`).join("")
  const bytes = zipFixture(
    epubEntries.map(({ name, text }) => ({
      name,
      text:
        name === "book/chapter.xhtml"
          ? text.replace(/<body>.*<\/body>/u, `<body>${body}</body>`)
          : text,
    })),
  )
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  return { book, sections }
}

it("measures dense multilingual prose and preserves every scalar across splits", async () => {
  const { book, sections } = await denseBook()
  try {
    const result = await headingPreview(draft(book))
    if (!("windows" in result)) throw new TypeError(result.reason)
    const ranges = result.windows.flatMap((window) => window.ranges)
    const expected = sections.map((s) => s.heading + s.text).join("")
    expect(ranges.map((r) => r.text).join("")).toBe(expected)
    expect(ranges.every((r) => r.text.isWellFormed())).toBe(true)
    expect(result.windows.every((w) => w.fits && w.checks)).toBe(true)
    expect(result.windows.some((w) => w.sections.length > 1)).toBe(true)
    const summary = {
      current: result.currentWindows,
      proposed: result.windows.length,
      attempts: result.minimumAttempts,
      shortfall: result.shortfall,
      units: expected.length,
      bytes: result.windows.map((w) => [
        w.serializedBytes,
        w.checks?.representativeMap.serializedBytes,
        w.checks?.representativeFindings.serializedBytes,
      ]),
    }
    const directory = await evidenceDirectory("heading-preview")
    await writeFile(join(directory, "counts.json"), JSON.stringify(summary), { flag: "wx" })
  } finally {
    await book.close()
  }
}, 30000)

it.each(["complete", "interrupted", "resume", "lost"] as const)(
  "retains ordered children across six packed windows: %s",
  async (scenario) => {
    const { book } = await denseBook()
    try {
      await exerciseHierarchy(draft(book), scenario, join(book.privateDataRoot, "packed.sqlite"))
    } finally {
      await book.close()
    }
  },
  30000,
)

it("packs four adjacent headings without losing individual source transitions", async () => {
  const book = await importBook()
  try {
    const result = await headingPreview(draft(book))
    if (result.kind !== "ready") throw new TypeError(result.reason)

    expect(result.windows).toHaveLength(1)
    expect(result.windows[0]?.ranges?.map((range) => range.text)).toEqual(inventory)
    expect(result).toMatchObject({ dispatch: false, currentWindows: 4, minimumAttempts: 22 })
    expect(result.windows[0]?.sections).toEqual(
      book.setup.analysis.processing?.plan?.map(({ groupId }) => groupId),
    )
  } finally {
    await book.close()
  }
})

it("refuses a stale signed plan rather than relabeling its groups", async () => {
  const book = await importBook()
  try {
    const result = await headingPreview({ ...draft(book), setup: book.setup })
    expect(result).toMatchObject({ kind: "limited", reason: "fresh-draft-required" })
  } finally {
    await book.close()
  }
})

const header = z.object({
  kind: z.string(),
  task: z.string().optional(),
  interpretations: z.array(z.object({ id: z.string() })).optional(),
  maps: z.array(z.object({ groupId: z.string() })).optional(),
})
const passage = z.object({
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
})

it.each(["correct", "interrupt", "omission", "contradiction", "lost-check"])(
  "runs measured packed requests through the original matrix: %s",
  async (scenario) => {
    const book = await importBook()
    const stages: string[] = []
    const evidence = new Map<string, string[]>()
    try {
      const result = await readPackedOffline(draft(book), (request) => {
        const [first, ...rest] = wirePayload(request.prompt)
        const { kind, task, maps, interpretations } = header.parse(first)
        const rows = passage.array().parse(rest)
        stages.push(task ?? kind)
        evidence.set(
          task ?? kind,
          rows.map((row) => row.text),
        )
        if (kind === "chapter-map") {
          if (scenario === "interrupt") return null
          const claims = rows.map(({ text, ...citation }) => ({ text, citations: [citation] }))
          return {
            complete: true,
            claimStatus: "claims",
            purpose: null,
            summary: claims[0],
            claims,
            concepts: [],
            definitions: [],
            examples: [],
            qualifications: [],
            uncertainties: [],
          }
        }
        if (maps) {
          const resource = book.normalization.resources[0]
          if (resource?.status !== "included") throw new TypeError("Missing first passage")
          const citation = {
            resourcePath: resource.path,
            blockId: resource.blocks[0]?.id,
            start: 0,
            end: inventory[0].length,
          }
          const text = scenario === "contradiction" ? "RED everywhere" : "Initially RED"
          return {
            complete: true,
            representedGroupIds: maps.map((m) => m.groupId),
            thesis: [{ text, citations: [citation] }],
            progression: [{ text: "Opening proposal", citations: [citation] }],
            connections: [],
            conflicts: [],
            changesOfPosition: [],
            uncertainties: [],
          }
        }
        if (task === "window-findings" && scenario === "lost-check") return null
        const conflict =
          scenario === "contradiction" &&
          task === "window-findings" &&
          rows.some((row) => row.text === inventory[2])
        return {
          decisions: interpretations?.map(({ id }) => ({
            id,
            verdict: conflict ? "contradicted" : "supported",
            explanation: "Synthetic comparison",
          })),
          mapCoverage:
            task === "map-omission"
              ? {
                  verdict: scenario === "omission" ? "uncertain" : "none",
                  explanation: "Synthetic coverage",
                  sources: [],
                }
              : null,
        }
      })

      expect(evidence.get("chapter-map")).toEqual(inventory)
      if (scenario === "interrupt") {
        expect(stages).toEqual(["chapter-map"])
        expect(result.outcome).toBe("interrupted")
      } else {
        expect(stages.slice(0, 2)).toEqual(["chapter-map", "book-synthesis"])
        expect(evidence.get("map-omission")).toEqual(inventory)
        expect(evidence.get("window-findings")).toEqual(inventory)
        if (scenario === "lost-check") {
          expect(stages.at(-1)).toBe("window-findings")
          expect(stages).not.toContain("synthesis-citations")
        } else expect(stages).toContain("synthesis-citations")
        expect(result.outcome).toBe(scenario === "correct" ? "checked-offline" : "blocked")
      }
      expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
    } finally {
      await book.close()
    }
  },
)

it("returns the whole unsent source when prior usage leaves too few attempts", async () => {
  const book = await importBook()
  try {
    const result = await headingPreview({ ...draft(book), used: 43 })
    expect(result).toMatchObject({ kind: "limited", reason: "attempt-budget-limit", shortfall: 1 })
    expect(result.unsent).toHaveLength(4)
  } finally {
    await book.close()
  }
})
