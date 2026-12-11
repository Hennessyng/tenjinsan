import { AnalysisRevision } from "@reading-studio/contracts"
import { afterEach, expect, it, vi } from "vitest"
import { questionReferenceContract } from "../src/question-reference-contract.ts"
import { syntheticReferenceOutput } from "./question-reference-fixture.ts"
import { questionReferenceTestContext } from "./question-reference-test-context.ts"

const resources: ReturnType<typeof questionReferenceTestContext>[] = []
afterEach(() => {
  for (const resource of resources.splice(0)) resource.fixture.close()
  vi.unstubAllGlobals()
})
function given() {
  const item = questionReferenceTestContext()
  resources.push(item)
  return item
}

it("resolves exact approved spans, preserves qualifications and replays application identities", () => {
  // Given
  const { current, contract, wire } = given()
  const original = JSON.stringify(wire)
  // When
  const draft = contract.parse(wire)
  // Then
  expect(draft.analysisRevisionId).toBe(current.analysis.id)
  expect(draft.contextRevisionId).toBe(current.input.context.revisionId)
  expect(draft.lenses.map((lens) => lens.sources)).toEqual(
    current.draft.lenses.map((lens) => lens.sources),
  )
  expect(draft.lenses.map((lens) => lens.complications)).toEqual(
    current.draft.lenses.map((lens) => lens.complications),
  )
  expect(new Set(draft.lenses.map((lens) => lens.revisionId)).size).toBe(2)
  expect(contract.parseText(JSON.stringify(wire))).toEqual(draft)
  expect(JSON.stringify(wire)).toBe(original)
  expect(
    contract.catalog.findings.filter((finding) => finding.category === "qualification"),
  ).toHaveLength(current.analysis.qualifications.length)
  expect(fetch).not.toHaveBeenCalled()
})

it("does not allow a returned catalog entry to retarget an approved reference", () => {
  // Given
  const { contract, wire } = given()
  const entry = contract.catalog.citations[0]
  if (!entry) throw new TypeError("Synthetic catalog entry missing")
  const retained = entry.span
  // When
  const changed = Reflect.set(entry, "span", {
    ...entry.span,
    originalFragment: "Different synthetic bytes",
  })
  // Then
  expect(changed).toBe(false)
  expect(contract.catalog.resolve(entry.id)).toEqual(retained)
  expect(contract.parse(wire).lenses[0]?.sources[0]).toEqual(retained)
})

it("permits multiple distinct approved references and reuse across different lenses", () => {
  // Given
  const { input, current } = given()
  const first = input.analysis.claims[0]
  const span = first?.sources[0]
  if (!first || !span) throw new TypeError("Synthetic span missing")
  const second = {
    ...span,
    start: span.start + 1,
    originalFragment: span.originalFragment.slice(1),
  }
  const analysis = AnalysisRevision.parse({
    ...input.analysis,
    concepts: [
      {
        id: "second-synthetic-finding",
        text: "Another approved synthetic detail",
        sources: [second],
      },
    ],
  })
  const context = { ...input, analysis }
  const contract = questionReferenceContract(context)
  const wire = syntheticReferenceOutput(context, current.draft)
  const lens = wire.lenses[0]
  if (!lens) throw new TypeError("Synthetic lens missing")
  lens.evidenceRefs = [contract.catalog.reference(span), contract.catalog.reference(second)]
  // When
  const parsed = contract.parse(wire)
  // Then
  expect(parsed.lenses[0]?.sources).toEqual([span, second])
  expect(parsed.lenses[1]?.sources).toEqual([span])
})

it("restores optional page metadata only from the approved catalog, never the provider wire", () => {
  // Given
  const { input, current } = given()
  const page = "Synthetic page label"
  const finding = (item: (typeof input.analysis.claims)[number]) => ({
    ...item,
    sources: item.sources.map((span) => ({ ...span, pageLabel: page })),
  })
  const analysis = AnalysisRevision.parse({
    ...input.analysis,
    claims: input.analysis.claims.map(finding),
    concepts: input.analysis.concepts.map(finding),
    qualifications: input.analysis.qualifications.map(finding),
  })
  const normalization = {
    ...input.normalization,
    resources: input.normalization.resources.map((resource) =>
      resource.status === "included"
        ? { ...resource, blocks: resource.blocks.map((block) => ({ ...block, pageLabel: page })) }
        : resource,
    ),
  }
  const context = { ...input, analysis, normalization }
  const draft = {
    ...current.draft,
    lenses: current.draft.lenses.map((lens) => ({
      ...lens,
      sources: lens.sources.map((span) => ({ ...span, pageLabel: page })),
      complications: lens.complications.map((item) => ({
        ...item,
        sources: item.sources.map((span) => ({ ...span, pageLabel: page })),
      })),
    })),
  }
  const wire = syntheticReferenceOutput(context, draft)
  // When
  const resolved = questionReferenceContract(context).parse(wire)
  // Then
  expect(
    resolved.lenses.every((lens) => lens.sources.every((span) => span.pageLabel === page)),
  ).toBe(true)
  expect(JSON.stringify(wire)).not.toContain(page)
  expect(JSON.stringify(wire)).not.toContain("originalFragment")
})
