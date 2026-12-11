import { AnalysisRevision } from "@reading-studio/contracts"
import { vi } from "vitest"
import { questionReferenceContract } from "../src/question-reference-contract.ts"
import { questionIdentityFixture } from "./question-identity-fixture.ts"
import { referenceDraft } from "./question-reference-fixture.ts"

export function questionReferenceTestContext() {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new TypeError("Network forbidden")
    }),
  )
  const fixture = questionIdentityFixture()
  const base = fixture.scope("catalog")
  const claim = base.analysis.claims[0]
  if (!claim) throw new TypeError("Synthetic approved claim missing")
  const current = {
    ...base,
    analysis: AnalysisRevision.parse({
      ...base.analysis,
      qualifications: [
        {
          id: "synthetic-qualification",
          text: "Synthetic interpretation has limits",
          sources: claim.sources,
        },
      ],
    }),
  }
  const normalization = fixture.storage.sources.getNormalization(
    current.setup.analysis.normalizationRevisionId,
  )
  if (!normalization) throw new TypeError("Synthetic normalization missing")
  const input = {
    setup: current.setup,
    analysis: current.analysis,
    normalization,
    contextRevisionId: current.input.context.revisionId,
  }
  return {
    fixture,
    current,
    input,
    contract: questionReferenceContract(input),
    wire: referenceDraft(fixture.storage, current),
  }
}
