import { BATCHED_VERIFICATION_VERSION } from "@reading-studio/contracts"
import { sizeJourney } from "../../packages/generation/src/journey-sizing.ts"
import { NORMAL_MAX_FINDING_BATCHES } from "../../packages/generation/src/normal-batched-draft.ts"
import { wholeBookAllowance } from "../../packages/generation/src/whole-book-budget.ts"

export function worksheet(input: {
  windows: number
  images: number
  grouped: boolean
  sections: number
  followUps: number
  batches: number
  budget: number
  prior: number
}) {
  const { windows, images, grouped, sections, followUps, batches, budget, prior } = input
  if (
    ![windows, images, sections, followUps, batches, budget, prior].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1000000,
    ) ||
    !windows ||
    windows > 128 ||
    !sections ||
    !batches ||
    batches > NORMAL_MAX_FINDING_BATCHES
  )
    throw new RangeError("Invalid scenario")
  const parentCalls = grouped && windows > 2 ? Math.ceil(windows / 2) : 0
  const reading = {
    mapCalls: windows,
    parentCalls,
    rootCalls: 1,
    omissionCalls: windows,
    windowCheckCalls: windows * batches,
    rootCheckCalls: batches,
  }
  const packed = Object.values(reading).reduce((sum, n) => sum + n, 0)
  const allowance = wholeBookAllowance({
    windows,
    used: 0,
    cap: 64,
    verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: batches },
  })
  if (2 * packed !== allowance.plannedAttempts - allowance.reservedLaterAttempts + 2 * parentCalls)
    throw new Error("Reading reserve mismatch")
  const journey = sizeJourney({
    packed,
    images,
    sections,
    followUps,
    validation: null,
    recovery: null,
    sharedCap: null,
    prior: { probe: 0, recovery: 0, checks: 0, other: prior, uncertain: 0 },
  })
  const stages = {
    ...reading,
    recoveryCalls: images,
    validationCalls: images,
    graphCalls: 1,
    followUpCalls: followUps,
    briefCalls: 1,
    outlineCalls: 1,
    rereadCalls: sections,
    lessonCalls: sections,
    visualCalls: sections,
  }
  const calls = Object.values(stages).reduce((sum, n) => sum + n, 0)
  if (journey.reserved !== 2 * calls || journey.admission) throw new Error("Journey mismatch")
  return {
    stages,
    calls,
    repairs: calls,
    reserved: journey.reserved,
    shortfall: Math.max(0, prior + journey.reserved - budget),
    admission: 0,
  }
}

export function scenarios(windows: number, images: number, grouped: boolean) {
  const base = {
    windows,
    images,
    grouped,
    prior: 0,
    sections: 1,
    followUps: 0,
    batches: 1,
    budget: 1024,
  }
  const low = worksheet(base)
  const high = worksheet({
    ...base,
    sections: 2,
    followUps: 1,
    batches: NORMAL_MAX_FINDING_BATCHES,
  })
  return {
    ...high.stages,
    baseCalls: low.calls,
    repairSlots: low.repairs,
    stressCalls: high.calls,
    stressAttempts: high.reserved,
    baseGap1024: low.shortfall,
    stressGap1024: high.shortfall,
    stressGap2048: Math.max(0, high.reserved - 2048),
    earlyProofCalls: images ? 2 : 0,
    earlyProofRepairs: 0,
    supportedPreflight: 0,
    tokenUsageKnown: 0,
    providerMessagesKnown: 0,
    authorizedAttempts: 0,
  }
}
