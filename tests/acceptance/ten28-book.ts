import {
  assertNever,
  BookEdition,
  ChapterPartMap,
  NormalizationRevision,
} from "@reading-studio/contracts"
import type { ProviderReceipt, StructuredRequest } from "@reading-studio/providers"
import { z } from "zod"
import { BatchedRuntimeAdapter } from "../../apps/worker/tests/whole-book-batch-runtime-fixture.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

// The source and the inventory are separately authored, not derived from parser output.
export const inventory = [
  "Opening: use RED everywhere.",
  "Middle: coastal sites are exempt.",
  "Final: BLUE replaces RED for all non-exempt sites.",
  "Appendix: coastal sites must use GREEN.",
] as const

export async function importBook(
  drop?:
    | "middle"
    | "appendix"
    | "paragraph"
    | "historical"
    | "image"
    | "cover"
    | "stale"
    | "svg"
    | "old-svg"
    | "missing",
) {
  const svg = drop === "svg" || drop === "old-svg"
  const extra =
    drop === "paragraph" ? "<p>Exception: islands follow the coast.</p><p>Keep this note.</p>" : ""
  const bytes = zipFixture([
    ...epubEntries.filter((e) => e.name === "mimetype" || e.name === "META-INF/container.xml"),
    {
      name: "book/package.opf",
      text: `<package xmlns="http://www.idpf.org/2007/opf"><manifest>
        ${drop === "cover" ? '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>' : ""}
        <item id="a" href="rules.xhtml" media-type="application/xhtml+xml"/>
        ${svg ? '<item id="art" href="art.svg" media-type="image/svg+xml"/>' : ""}
        ${drop === "missing" ? '<item id="art" href="absent.xhtml" media-type="application/xhtml+xml"/>' : ""}
        <item id="m" href="middle.xhtml" media-type="application/xhtml+xml"/>
        <item id="f" href="final.xhtml" media-type="application/xhtml+xml"/>
        <item id="b" href="appendix.xhtml" media-type="application/xhtml+xml"/>
        </manifest><spine>${drop === "cover" ? '<itemref idref="cover"/>' : ""}
        <itemref idref="a"/>${svg || drop === "missing" ? '<itemref idref="art"/>' : ""}
        <itemref idref="m"/><itemref idref="f"/>
        <itemref idref="b" linear="no"/></spine></package>`,
    },
    ...(svg ? [{ name: "book/art.svg", text: '<svg xmlns="http://www.w3.org/2000/svg"/>' }] : []),
    {
      name: "book/cover.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><img alt="cover"/></body></html>`,
    },
    {
      name: "book/rules.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Opening: use RED everywhere.</h1>${drop === "image" ? '<img alt="map"/>' : ""}</body></html>`,
    },
    {
      name: "book/middle.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Middle: coastal sites are exempt.</h1>${extra}</body></html>`,
    },
    {
      name: "book/final.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Final: BLUE replaces RED for all non-exempt sites.</h1></body></html>`,
    },
    {
      name: "book/appendix.xhtml",
      text: `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Appendix: coastal sites must use GREEN.</h1></body></html>`,
    },
  ])
  const parsed = await extract(bytes, "epub")
  const normalization = drop
    ? NormalizationRevision.parse({
        ...parsed.normalization,
        resources: parsed.normalization.resources
          .filter((r) => {
            if (drop === "middle" || drop === "stale") return r.path !== "book/middle.xhtml"
            return drop !== "appendix" || r.path !== "book/appendix.xhtml"
          })
          .map((r) =>
            drop === "paragraph" && r.path === "book/middle.xhtml" && r.status === "included"
              ? { ...r, blocks: r.blocks.filter((_, index) => index !== 1) }
              : r,
          ),
      })
    : parsed.normalization
  const edition =
    drop === "historical" || drop === "stale" || drop === "old-svg"
      ? BookEdition.parse({ ...parsed.edition, epubSpineHash: undefined, epubTextHash: undefined })
      : parsed.edition
  const fixture = await persistedSource(bytes, { edition, normalization }, { draftOnly: true })
  return {
    ...fixture,
    reimport: async () => fixture.storage.sources.persistDocument(await extract(bytes, "epub")),
  }
}

const Passage = z.object({
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
})
const Header = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("chapter-map") }),
  z.object({ kind: z.literal("book-synthesis"), maps: z.array(ChapterPartMap) }),
  z.object({
    kind: z.literal("batched-original-verification"),
    task: z.string(),
    interpretations: z.array(z.object({ id: z.string(), text: z.string() })),
  }),
])

// Test oracle only. A wrong candidate must meet the actual contradictory original in a check.
export class RulesAdapter extends BatchedRuntimeAdapter {
  readonly mapped: z.infer<typeof Passage>[] = []
  readonly stages: string[] = []
  readonly synthesisParts: string[] = []
  readonly checkedWindows: string[] = []
  constructor(readonly scenario: "correct" | "wrong" | "interrupt" | "middle" = "correct") {
    super()
  }

  override async dispatch(request: StructuredRequest): Promise<ProviderReceipt> {
    this.requests.push(request)
    const [head, ...rest] = z
      .array(z.unknown())
      .parse(JSON.parse(request.prompt.split("\n").at(-1) ?? ""))
    const header = Header.parse(head)
    const passages = Passage.array().parse(rest)
    this.stages.push(header.kind)
    const reply = (value: unknown): ProviderReceipt => ({
      kind: "output",
      text: JSON.stringify(value),
      usage: { kind: "unknown" },
    })
    switch (header.kind) {
      case "chapter-map": {
        const [first] = passages
        if (!first || passages.length !== 1) throw new TypeError("Expected one headed passage")
        this.mapped.push(first)
        if (this.scenario === "interrupt" && first.text === inventory[3])
          return reply({ fixtureTransport: "incomplete" })
        const { text, ...citation } = first
        const statement = { text, citations: [citation] }
        return reply({
          complete: !(this.scenario === "middle" && text === inventory[1]),
          claimStatus: "claims",
          purpose: null,
          summary: statement,
          claims: [statement],
          concepts: [],
          definitions: [],
          examples: [],
          qualifications: [],
          uncertainties: [],
        })
      }
      case "book-synthesis": {
        this.synthesisParts.push(...header.maps.map((m) => m.partId))
        const citations = header.maps.flatMap((m) =>
          m.summary.sources.map(({ resourcePath, blockId, start, end }) => ({
            resourcePath,
            blockId,
            start,
            end,
          })),
        )
        const rule = this.scenario === "wrong" ? "RED" : "BLUE"
        return reply({
          complete: true,
          representedGroupIds: header.maps.map((m) => m.groupId),
          thesis: [{ text: `Use ${rule} inland and GREEN on the coast.`, citations }],
          progression: [
            {
              text: "The coastal exemption survived the revision of the opening RED rule.",
              citations,
            },
          ],
          connections: [],
          conflicts: [],
          changesOfPosition: [],
          uncertainties: [],
        })
      }
      case "batched-original-verification": {
        if (header.task === "window-findings")
          this.checkedWindows.push(...passages.map((p) => p.text))
        const reversal = passages.some((p) => p.text === inventory[2])
        return reply({
          decisions: header.interpretations.map(({ id, text }) => ({
            id,
            verdict:
              reversal && text === "Use RED inland and GREEN on the coast."
                ? "contradicted"
                : "supported",
            explanation: "Synthetic source comparison",
          })),
          mapCoverage:
            header.task === "map-omission"
              ? { verdict: "none", explanation: "Synthetic map", sources: [] }
              : null,
        })
      }
      default:
        return assertNever(header)
    }
  }
}
