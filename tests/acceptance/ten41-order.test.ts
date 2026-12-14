import { assertNever } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import { z } from "zod"
import { importBook, inventory, RulesAdapter } from "./ten28-book.ts"
import { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"
import { wirePayload } from "./ten29/processing-evidence.ts"

const turn = z.object({ input: z.tuple([z.object({ text: z.string() })]) })

it.each(["interrupt", "correct"] as const)(
  "checks actual dispatch order through settlement for %s final map",
  async (scenario) => {
    const book = await importBook()
    const adapter = new RulesAdapter(scenario)
    try {
      const run = await exerciseNormalV4(book, adapter)
      if (run.kind !== "processed") throw new TypeError("Synthetic setup refused")

      const payloads = turn
        .array()
        .parse(run.native)
        .map(({ input }) => wirePayload(input[0].text))
      expect(payloads).toEqual(adapter.requests.map(({ prompt }) => wirePayload(prompt)))
      const stages = payloads.map(([header]) => z.object({ kind: z.string() }).parse(header).kind)
      const maps = inventory.map(() => "chapter-map")
      expect(payloads.slice(0, maps.length).map((payload) => payload.slice(1))).toEqual(
        inventory.map((text) => [expect.objectContaining({ text })]),
      )
      const data = run.analysis.wholeBook
      switch (scenario) {
        case "interrupt":
          expect(stages).toEqual(maps)
          expect(data?.parts.at(-1)?.status).toBe("uncertain")
          expect(data?.phase).toBe("blocked")
          break
        case "correct":
          expect(stages.slice(0, 5)).toEqual([...maps, "book-synthesis"])
          expect(stages.filter((kind) => kind === "book-synthesis")).toHaveLength(1)
          expect(adapter.synthesisParts).toEqual(data?.parts.map((part) => part.id))
          expect(data?.phase).toBe("complete")
          break
        default:
          assertNever(scenario)
      }
    } finally {
      await book.close()
    }
  },
  30000,
)
