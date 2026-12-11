import { OutlineContent } from "@reading-studio/contracts"
import { DiscoveryDraft } from "@reading-studio/generation/questions"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { expect, it } from "vitest"
import { productionWireReply } from "./production-wire.ts"

const graph = completeGraphFixtures("openrouter")
const span = graph.analysis.claims[0]?.sources[0]
if (!span) throw new TypeError("Synthetic source missing")
const citations = JSON.stringify([{ id: "citation-1", span }])
const repair = JSON.stringify({
  schemaRepair: {
    format: "json-only",
    issues: [
      {
        code: "custom",
        path: ["sections", 0, "questionIndex"],
        rule: "approved-outline-question-index",
      },
    ],
  },
})
const questionPrompt = `Create distinct book-grounded bilingual choice lenses; Exact analysisRevisionId=analysis-fixture, contextRevisionId=context-fixture. Citations: ${citations} Passages: [] Evidence: [{"sources":[{"reference":"citation-1"}]}]\n[]`
const brief = {
  guidingQuestion: { en: "What matters?", ja: "何が重要ですか？" },
  supportingQuestions: [],
  exclusions: ["Diagnosis"],
  purpose: "Synthetic routing",
}
const retained = {
  qualifications: graph.analysis.claims.map((claim) => ({ ...claim, id: "qualification-1" })),
  excludedAreas: brief.exclusions,
}
const contract = JSON.stringify({
  outlineContract: {
    retained,
    approvedQuestions: [{ questionIndex: 0, question: brief.guidingQuestion }],
  },
})
const outlinePrompt = `Write a bilingual teaching outline from this approved reader brief and retrieved book evidence. Citations: ${citations} Passages: [] Brief: ${JSON.stringify(brief)} Evidence: [{"sources":["citation-1"]}]\n[]`

it.each([
  { kind: "initial", prefix: "" },
  { kind: "repair", prefix: `${repair}\n` },
])("routes $kind question replies", ({ prefix }) => {
  // Given / When
  const output = productionWireReply(`${prefix}${questionPrompt}`, "normal", "openai")
  // Then
  const draft = DiscoveryDraft.parse(output)
  expect(draft.analysisRevisionId).toBe("analysis-fixture")
  expect(draft.lenses[0]?.sources).toEqual([span])
})

it.each([
  { kind: "initial", prefix: `${contract}\n` },
  { kind: "repair", prefix: `${repair}\n${contract}\n` },
])("routes $kind outline contracts and retains approved fields", ({ prefix }) => {
  // Given / When
  const output = productionWireReply(`${prefix}${outlinePrompt}`, "normal", "openai")
  // Then
  const draft = OutlineContent.parse(output)
  expect(draft.qualifications).toEqual(retained.qualifications)
  expect(draft.excludedAreas).toEqual(retained.excludedAreas)
  expect(draft.sections[0]?.sources).toEqual([span])
})

it("keeps invalid-citation fault injection active on a prefixed question repair", () => {
  // Given / When
  const output = productionWireReply(`${repair}\n${questionPrompt}`, "invalid-citation", "openai")
  // Then
  const draft = DiscoveryDraft.parse(output)
  expect(draft.lenses[0]?.sources[0]?.blockId).toBe("forged-block")
  expect(draft.lenses[0]?.complications[0]?.sources[0]?.blockId).toBe("forged-block")
})
