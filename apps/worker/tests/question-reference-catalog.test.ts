import {
  analysisCacheKey,
  NormalizedStudySetup,
  StudySetupRevision,
} from "@reading-studio/contracts"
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
  "source-hash",
  "source-revision",
  "quote-bytes",
  "range",
  "page-label",
  "excluded-qualification",
] as const)("refuses an inconsistent approved catalog: %s", (fault) => {
  // Given
  const { input } = given()
  let changed: unknown
  const first = input.analysis.claims[0]
  if (!first) throw new TypeError("Synthetic claim missing")
  switch (fault) {
    case "source-hash":
      changed = { ...input, normalization: { ...input.normalization, editionHash: "b".repeat(64) } }
      break
    case "source-revision":
      changed = { ...input, normalization: { ...input.normalization, id: "foreign-normalization" } }
      break
    case "quote-bytes":
      changed = {
        ...input,
        analysis: {
          ...input.analysis,
          claims: [
            {
              ...first,
              sources: first.sources.map((span) => ({
                ...span,
                originalFragment: "Different synthetic quote",
              })),
            },
          ],
        },
      }
      break
    case "range":
      changed = {
        ...input,
        analysis: {
          ...input.analysis,
          claims: [{ ...first, sources: first.sources.map((span) => ({ ...span, end: 99999 })) }],
        },
      }
      break
    case "page-label":
      changed = {
        ...input,
        analysis: {
          ...input.analysis,
          claims: [
            {
              ...first,
              sources: first.sources.map((span) => ({ ...span, pageLabel: "Invented page" })),
            },
          ],
        },
      }
      break
    case "excluded-qualification": {
      const span = first.sources[0]
      if (!span) throw new TypeError("Synthetic span missing")
      const setup = StudySetupRevision.parse({
        ...input.setup,
        analysis: {
          ...input.setup.analysis,
          scope: {
            kind: "partial",
            selected: [{ resourcePath: span.resourcePath, blockIds: ["selected-only"] }],
            exclusions: input.setup.analysis.scope.selected,
          },
        },
      })
      const normalization = {
        ...input.normalization,
        resources: input.normalization.resources.map((resource) =>
          resource.status === "included" && resource.path === span.resourcePath
            ? {
                ...resource,
                blocks: [
                  ...resource.blocks,
                  { id: "selected-only", text: "Allowed synthetic material" },
                ],
              }
            : resource,
        ),
      }
      expect(NormalizedStudySetup.safeParse({ setup, normalization }).success).toBe(true)
      const analysis = {
        ...input.analysis,
        claims: [
          {
            ...first,
            sources: [
              { ...span, blockId: "selected-only", start: 0, end: 7, originalFragment: "Allowed" },
            ],
          },
        ],
        concepts: [],
        chapters: [
          { resourcePath: span.resourcePath, blockIds: ["selected-only"], status: "complete" },
        ],
        cacheInput: setup.analysis,
        cacheKey: analysisCacheKey(setup.analysis),
      }
      changed = { ...input, setup, normalization, analysis }
      break
    }
    default:
      throw new TypeError(`Unknown catalog fault: ${fault satisfies never}`)
  }
  // When / Then
  expect(() => questionReferenceContract(changed)).toThrow()
})
