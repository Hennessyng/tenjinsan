import { rmSync } from "node:fs"
import { NormalizationRevision, StudySetupRevision } from "@reading-studio/contracts"
import { bookMapRequestsFit, prepareBookMapScope } from "@reading-studio/generation"
import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import { bookMapFixture } from "./book-map-fixture.ts"

const fixtures: ReturnType<typeof bookMapFixture>[] = []
afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    fixture.storage.close()
    rmSync(fixture.directory, { recursive: true, force: true })
  }
})

function source(text: string, count = 1) {
  const fixture = bookMapFixture(text, count)
  fixtures.push(fixture)
  const original = fixture.storage.sources.getSetup("setup-1")
  const normalization = fixture.storage.sources.getNormalization("normalization-1")
  if (!original || !normalization) throw new TypeError("Missing fixture")
  const setup = StudySetupRevision.parse({
    ...original,
    analysis: {
      ...original.analysis,
      scope: { ...original.analysis.scope, kind: "whole-document" },
      analysisPromptVersion: "whole-book-2",
      analysisSchemaVersion: "whole-book-2",
    },
  })
  return { fixture, setup, normalization }
}

const Range = z.object({
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
})
const Packed = z.object({ ranges: z.array(Range), groupId: z.string() })

it("packs adjacent short paragraphs without spending one call per paragraph", () => {
  // Given: 200 ordinary paragraphs plus a second resource, no grant created by preparation.
  const input = source("短い段落。", 200)
  // When
  const result = prepareBookMapScope(input.setup, input.normalization)
  // Then
  expect(result.kind).toBe("ready")
  if (result.kind !== "ready") throw new TypeError("Expected packed plan")
  expect(result.windows.length).toBeLessThanOrEqual(2)
  const packed = z.array(Packed).parse(result.windows)
  expect(packed.flatMap((part) => part.ranges)).toHaveLength(201)
  expect(input.fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
})

it("splits mixed Unicode without changing or splitting a surrogate pair", () => {
  // Given: a supplementary character exactly at the old UTF-16 split boundary.
  const text = `${"日".repeat(11999)}🧭${'a\\"'.repeat(9000)}`
  const input = source(text)
  // When
  const result = prepareBookMapScope(input.setup, input.normalization)
  // Then
  expect(result.kind).toBe("ready")
  if (result.kind !== "ready") throw new TypeError("Expected split plan")
  const parts = z
    .array(Packed)
    .parse(result.windows)
    .flatMap((part) => part.ranges)
    .filter((range) => range.resourcePath === "text/chapter.xhtml")
  expect(parts.length).toBeGreaterThan(1)
  expect(parts.map((part) => part.text).join("")).toBe(text)
  let cursor = 0
  for (const part of parts) {
    expect(part.start).toBe(cursor)
    expect(part.text).toBe(text.slice(part.start, part.end))
    expect(part.text.isWellFormed()).toBe(true)
    cursor = part.end
  }
  expect(cursor).toBe(text.length)
})

it("preserves heading hierarchy across resource boundaries and labels unheaded structure honestly", () => {
  // Given: nested headings and a chapter continuation in a supplementary resource.
  const input = source("Front matter", 4)
  const normalization = NormalizationRevision.parse({
    ...input.normalization,
    resources: input.normalization.resources.map((resource, index) =>
      resource.status === "included" && index === 0
        ? {
            ...resource,
            blocks: resource.blocks.map((block, i) => ({
              ...block,
              text: ["Front matter", "Chapter", "Section", "Body"][i] ?? "Body",
              ...(i === 1 ? { heading: 1 } : i === 2 ? { heading: 2 } : {}),
            })),
          }
        : { ...resource, role: "supplementary" },
    ),
  })
  // When
  const result = prepareBookMapScope(input.setup, normalization)
  // Then
  expect(result.kind).toBe("ready")
  const plan = z
    .object({
      groups: z.array(
        z.object({
          id: z.string(),
          provenance: z.enum(["heading", "structural"]),
          parentId: z.string().nullable(),
          ranges: z.array(Range),
        }),
      ),
    })
    .parse(result)
  expect(plan.groups.map((group) => group.provenance)).toEqual(["structural", "heading", "heading"])
  expect(plan.groups[2]?.parentId).toBe(plan.groups[1]?.id)
  expect(plan.groups[2]?.ranges.map((range) => range.resourcePath)).toContain("text/company.xhtml")
  expect(plan.groups.flatMap((group) => group.ranges)).toHaveLength(5)
})

it("refuses a whole-book Send when the exact route has no verified token capacity", async () => {
  // Given
  const input = source("A short source.")
  const scope = prepareBookMapScope(input.setup, input.normalization)
  if (scope.kind !== "ready") throw new TypeError("Expected a local plan")
  // When
  const fits = await bookMapRequestsFit({ ...input, windows: scope.windows })
  // Then
  expect(fits).toBe(false)
  expect(input.fixture.storage.counts()).toMatchObject({ jobs: 0, attempts: 0 })
})
