import {
  BATCHED_VERIFICATION_VERSION,
  LOCAL_CHATGPT_INFERENCE_POLICY,
  type NormalizationRevision,
  StudySetupRevision,
  wholeBookScope,
} from "@reading-studio/contracts"
import { defaultSettings } from "@reading-studio/providers"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { proposeNormalBatchedDraft } from "../../packages/generation/src/normal-batched-draft.ts"
import { wholeBookAllowance } from "../../packages/generation/src/whole-book-budget.ts"
import { wholeBookGroups } from "../../packages/generation/src/whole-book-scope.ts"

export function localPlanningInput(
  normalization: NormalizationRevision,
  preprocessingVersion = "batched-capacity-4",
) {
  const { setup: template } = completeGraphFixtures("openrouter")
  return StudySetupRevision.parse({
    ...template,
    editionId: normalization.editionId,
    analysis: {
      ...template.analysis,
      editionHash: normalization.editionHash,
      normalizationRevisionId: normalization.id,
      scope: wholeBookScope(normalization),
      provider: bookFixtureCapacity.provider,
      model: bookFixtureCapacity.model,
      destination: bookFixtureCapacity.destination,
      settings: defaultSettings,
      analysisPromptVersion: "whole-book-2",
      analysisSchemaVersion: "whole-book-2",
      processing: {
        preprocessingVersion,
        synthesisVersion: BATCHED_VERIFICATION_VERSION,
        inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY,
        capacityId: bookFixtureCapacity.id,
      },
    },
  })
}

export async function planningReport(normalization: NormalizationRevision) {
  const setup = localPlanningInput(normalization)
  const groups = wholeBookGroups(setup, normalization)
  const sizes = groups.map((group) =>
    group.ranges.reduce((bytes, range) => bytes + Buffer.byteLength(range.text), 0),
  )
  const minimumWindows = sizes.reduce((n, size) => n + Math.ceil(size / 32000), 0)
  const budget = { cap: 64, used: 0 }
  const allowance = wholeBookAllowance({
    ...budget,
    windows: minimumWindows,
    verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 },
  })
  const input = { setup, normalization, ...budget }
  const normal = await proposeNormalBatchedDraft(input)
  const offline = await proposeNormalBatchedDraft({ ...input, capacity: bookFixtureCapacity })
  return {
    groups: groups.length,
    utf8Bytes: sizes.reduce((sum, n) => sum + n, 0),
    minimumWindows,
    minimumPlannedAttempts: allowance.plannedAttempts,
    cap: allowance.cap,
    admission: normal.kind === "limited" ? normal.reason : "ready",
    fixtureOnly: offline.kind === "limited" ? offline.reason : offline.windows.length,
  }
}
