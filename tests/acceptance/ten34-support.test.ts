import {
  BATCHED_VERIFICATION_VERSION,
  StudySetupRevision,
  VERIFICATION_ROOM_PREPROCESSING_VERSION,
} from "@reading-studio/contracts"
import { expect, it } from "vitest"
import type { SourceWindow } from "../../packages/generation/src/book-map-output.ts"
import { ChapterOutput, linkChapter } from "../../packages/generation/src/whole-book-output.ts"
import { importBook } from "./ten28-book.ts"

function span(blockId: string, text: string, start = 0) {
  return { resourcePath: "book/item.xhtml", blockId, text, start, end: start + text.length }
}

it("requires real body support per section and on a continued range only for paired plans", async () => {
  const book = await importBook()
  try {
    const setup = StudySetupRevision.parse({
      ...book.setup,
      analysis: {
        ...book.setup.analysis,
        processing: {
          ...book.setup.analysis.processing,
          plan: undefined,
          preprocessingVersion: VERIFICATION_ROOM_PREPROCESSING_VERSION,
          synthesisVersion: BATCHED_VERIFICATION_VERSION,
          grouping: "adjacent-headings-1",
        },
      },
    })
    const a = { ...span("first", "Rule"), heading: 1 }
    const b = { ...span("second", "Exception"), heading: 1 }
    const x = span("x", "Before noon")
    const y = span("y", "  Except Sundays")
    const tail = span("x", "After noon", x.end)
    const link = (ranges: SourceWindow[], cited: SourceWindow[], revision = setup) => {
      const citations = cited.map(({ resourcePath, blockId, start, end }) => ({
        resourcePath,
        blockId,
        start,
        end,
      }))
      const output = ChapterOutput.parse({
        complete: true,
        claimStatus: "no-claim",
        summary: { text: "Scope", citations },
        purpose: null,
        claims: [],
        concepts: [],
        definitions: [],
        examples: [],
        qualifications: [],
        uncertainties: [],
      })
      return linkChapter({ setup: revision, ranges, output, partId: "part", groupId: "group" })
    }
    const both = [a, x, b, y]
    const exception = span("middle", "Except during storms")
    expect(() => link([a, x, exception, b, y], both)).toThrow("invalid-citation")
    expect(link([a, b], [a, b]).complete).toBe(true)
    expect(link(both, [a, b], book.setup).complete).toBe(true)
    expect(link(both, [a, x, b, y]).complete).toBe(true)
    expect(link([tail, b, y], [tail, b, y]).complete).toBe(true)
    expect(() => link(both, [a, b])).toThrow("invalid-citation")
    expect(() => link(both, [a, x, b])).toThrow("invalid-citation")
    expect(() => link(both, [a, x, b, { ...y, end: 2 }])).toThrow("invalid-citation")
    expect(() => link([tail, b, y], [b, y])).toThrow("invalid-citation")
    expect(() => link([tail, b, y], [x, b, y])).toThrow("invalid-citation")
    expect(() => link([a, x, tail], [a, x])).toThrow("invalid-citation")
    expect(() => link([a, b], [a])).toThrow("invalid-citation")
    expect(() => link(both, [a, x, b, { ...y, resourcePath: "book/other" }])).toThrow()
  } finally {
    await book.close()
  }
})
