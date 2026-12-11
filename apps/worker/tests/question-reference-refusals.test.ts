import { afterEach, expect, it, vi } from "vitest"
import { questionReferenceContract } from "../src/question-reference-contract.ts"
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

it.each([
  "unknown-ref",
  "duplicate-list-ref",
  "legacy-span",
  "legacy-revision",
  "legacy-complication",
  "wrong-binding",
  "wrong-version",
  "choice-bounds",
  "duplicate-options",
  "unknown-group",
  "duplicate-lens",
] as const)("refuses %s with no alternate text-bearing path", (fault) => {
  // Given
  const { contract, wire, current } = given()
  const changed = structuredClone(wire)
  const first = changed.lenses[0]
  const second = changed.lenses[1]
  if (!first || !second || !first.options[0] || !second.options[0])
    throw new TypeError("Synthetic choices missing")
  const firstOptionId = first.options[0].id
  let invalid: unknown = changed
  switch (fault) {
    case "unknown-ref":
      first.evidenceRefs = ["PRIVATE_NATIVE_VALUE"]
      break
    case "duplicate-list-ref":
      first.evidenceRefs = [...first.evidenceRefs, ...first.evidenceRefs]
      break
    case "legacy-span":
      invalid = {
        ...changed,
        lenses: [{ ...first, sources: current.draft.lenses[0]?.sources }, second],
      }
      break
    case "legacy-revision":
      invalid = { ...changed, lenses: [{ ...first, revisionId: "model-version" }, second] }
      break
    case "legacy-complication":
      invalid = {
        ...changed,
        lenses: [
          {
            ...first,
            complications: [{ label: first.label, sources: current.draft.lenses[0]?.sources }],
          },
          second,
        ],
      }
      break
    case "wrong-binding":
      invalid = { ...changed, binding: "a".repeat(64) }
      break
    case "wrong-version":
      invalid = { ...changed, version: "question-evidence-refs-v0" }
      break
    case "choice-bounds":
      first.maxSelections = first.options.length + 1
      break
    case "duplicate-options":
      second.options = second.options.map((option, index) =>
        index === 0 ? { ...option, id: firstOptionId } : option,
      )
      break
    case "unknown-group":
      first.groupId = "foreign-group"
      break
    case "duplicate-lens":
      second.id = first.id
      break
    default:
      throw new TypeError(`Unknown test fault: ${fault satisfies never}`)
  }
  // When / Then
  expect(contract.schema.safeParse(invalid).success).toBe(false)
  expect(() => contract.parse(invalid)).toThrow()
})

it.each(["foreign-setup", "foreign-context", "changed-analysis-content"] as const)(
  "binds references to %s even if caller copies the new root binding",
  (fault) => {
    // Given
    const { input, wire } = given()
    let changed: unknown
    switch (fault) {
      case "foreign-setup":
        changed = { ...input, setup: { ...input.setup, id: "other-setup", studyId: "other-study" } }
        break
      case "foreign-context":
        changed = { ...input, contextRevisionId: "other-context" }
        break
      case "changed-analysis-content":
        changed = {
          ...input,
          analysis: {
            ...input.analysis,
            qualifications: input.analysis.qualifications.map((finding) => ({
              ...finding,
              text: "Different synthetic approved qualification",
            })),
          },
        }
        break
      default:
        throw new TypeError(`Unknown binding fault: ${fault satisfies never}`)
    }
    const foreign = questionReferenceContract(changed)
    // When / Then
    expect(foreign.schema.safeParse(wire).success).toBe(false)
    expect(foreign.schema.safeParse({ ...wire, binding: foreign.catalog.binding }).success).toBe(
      false,
    )
  },
)

it.each(["fenced", "multiple", "encoded"] as const)("never salvages %s output", (kind) => {
  // Given
  const { contract, wire } = given()
  const json = JSON.stringify(wire)
  const text =
    kind === "fenced"
      ? `\`\`\`json\n${json}\n\`\`\``
      : kind === "multiple"
        ? `${json}\n${json}`
        : JSON.stringify(json)
  // When / Then
  expect(() => contract.parseText(text)).toThrow()
})
