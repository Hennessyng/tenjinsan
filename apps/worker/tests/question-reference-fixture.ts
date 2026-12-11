import {
  type AnalysisRevision,
  contentDigest,
  type NormalizationRevision,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import { DiscoveryDraft } from "@reading-studio/generation/questions"
import type { Storage } from "@reading-studio/storage"
import type { questionIdentityScope } from "./question-identity-scope.ts"

export function syntheticReferenceOutput(
  context: {
    readonly setup: StudySetupRevision
    readonly analysis: AnalysisRevision
    readonly normalization: NormalizationRevision
    readonly contextRevisionId: string
  },
  rawDraft: unknown,
) {
  const draft = DiscoveryDraft.parse(rawDraft)
  const binding = contentDigest(
    JSON.stringify([
      "question-evidence-refs-v1",
      context.setup,
      context.analysis,
      context.normalization,
      context.contextRevisionId,
    ]),
  )
  const reference = (span: (typeof draft.lenses)[number]["sources"][number]) =>
    `evidence-${contentDigest(JSON.stringify([binding, span]))}`
  return {
    version: "question-evidence-refs-v1",
    binding,
    groups: draft.groups,
    lenses: draft.lenses.map((lens) => ({
      id: lens.id,
      groupId: lens.groupId,
      learningGoalKey: lens.learningGoalKey,
      label: lens.label,
      rationale: lens.rationale,
      prompt: lens.prompt,
      mode: lens.mode,
      minSelections: lens.minSelections,
      maxSelections: lens.maxSelections,
      options: lens.options,
      evidenceRefs: lens.sources.map(reference),
      complications: lens.complications.map((item) => ({
        label: item.label,
        evidenceRefs: item.sources.map(reference),
      })),
    })),
  }
}
export function referenceDraft(
  storage: Storage,
  current: ReturnType<typeof questionIdentityScope>,
  rawDraft: unknown = current.draft,
) {
  const normalization = storage.sources.getNormalization(
    current.setup.analysis.normalizationRevisionId,
  )
  if (!normalization) throw new TypeError("Synthetic normalization missing")
  return syntheticReferenceOutput(
    {
      setup: current.setup,
      analysis: current.analysis,
      normalization,
      contextRevisionId: current.input.context.revisionId,
    },
    rawDraft,
  )
}
