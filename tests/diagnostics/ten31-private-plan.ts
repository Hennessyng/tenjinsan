import {
  BATCHED_VERIFICATION_VERSION,
  LOCAL_CHATGPT_INFERENCE_POLICY,
  NormalizationRevision,
  StudySetupRevision,
  VERIFICATION_ROOM_PREPROCESSING_VERSION,
  wholeBookScope,
} from "@reading-studio/contracts"
import { defaultSettings, type VerifiedRouteCapacity } from "@reading-studio/providers"
import { validBatchPartition } from "../../packages/generation/src/batched-verification-source.ts"
import { packing } from "../../packages/generation/src/heading-preview.ts"
import { sizeJourney } from "../../packages/generation/src/journey-sizing.ts"
import { NORMAL_MAX_FINDING_BATCHES } from "../../packages/generation/src/normal-batched-draft.ts"
import { plannedWindowOriginals } from "../../packages/generation/src/verification-room.ts"
import { wholeBookAllowance } from "../../packages/generation/src/whole-book-budget.ts"
import { wholeBookGroups } from "../../packages/generation/src/whole-book-scope.ts"
import { sizes as envelopeSizes, recordRoot } from "./ten31-envelope.ts"
import { recursiveReport } from "./ten31-recursive.ts"
import { scenarios } from "./ten31-scenarios.ts"

// Preserve scalar boundaries and nested JSON byte costs, not source strings or identities.
export function surrogate(text: string) {
  return text.replace(/./gsu, (c) => {
    if (c === '"' || c === "\\") return "\\"
    if (c === "\n" || c === "\t" || c === "\r") return "\t"
    const width = Buffer.byteLength(c)
    if (!c.trim()) return width === 1 ? " " : width === 2 ? "\u00a0" : "\u3000"
    return width === 1 ? "x" : width === 2 ? "ø" : width === 3 ? "◇" : "🟦"
  })
}

function proxy(source: NormalizationRevision) {
  const resources = source.resources.flatMap((r, i) => {
    if (r.status !== "included") return []
    const path = String(i).padStart(
      Buffer.byteLength(JSON.stringify(JSON.stringify(r.path))) - 6,
      "r",
    )
    return [
      {
        status: r.status,
        role: r.role,
        path,
        blocks: r.blocks.map((b, j) => ({
          id: `b${i}_${j}`.padEnd(b.id.length, "b"),
          text: surrogate(b.text),
          heading: b.heading,
          structure: b.structure,
          ...(b.pageLabel ? { pageLabel: surrogate(b.pageLabel) } : {}),
        })),
      },
    ]
  })
  return NormalizationRevision.parse({
    id: "n".repeat(source.id.length),
    editionId: "e".repeat(source.editionId.length),
    editionHash: "0".repeat(64),
    parserVersion: "offline",
    normalizerVersion: "offline",
    coverage: source.coverage,
    resources,
  })
}

function scenario(normalization: NormalizationRevision, grouped: boolean) {
  const setup = StudySetupRevision.parse({
    id: "offline",
    studyId: "offline",
    editionId: normalization.editionId,
    analysis: {
      editionHash: normalization.editionHash,
      normalizationRevisionId: normalization.id,
      scope: wholeBookScope(normalization),
      provider: "chatgpt-subscription",
      model: "study-model",
      settings: defaultSettings,
      analysisPromptVersion: "whole-book-2",
      analysisSchemaVersion: "whole-book-2",
      destination: {
        provider: "chatgpt-subscription",
        accountId: "offline",
        installationId: "offline",
        workspaceId: null,
        connectionRevision: 0,
        billingRoute: "subscription-provider-managed",
      },
      processing: {
        preprocessingVersion: VERIFICATION_ROOM_PREPROCESSING_VERSION,
        synthesisVersion: BATCHED_VERIFICATION_VERSION,
        capacityId: "offline",
        inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY,
        ...(grouped ? { grouping: "adjacent-headings-1" } : {}),
      },
    },
    generation: { promptVersion: "offline", schemaVersion: "offline", settings: defaultSettings },
  })
  const destination = setup.analysis.destination
  if (!destination) throw new Error("Sizing contract")
  const capacity: VerifiedRouteCapacity = {
    destination,
    provider: "chatgpt-subscription",
    model: setup.analysis.model,
    id: "offline",
    contextTokens: 100000,
    maxOutputTokens: 6000,
    maxRequestBytes: 32000,
    evidence: "Non-authorizing byte scenario",
    evidenceScope: {
      kind: "synthetic-offline",
      measurement: "legacy-tool-input-pad-1",
      downstream: "unverified",
    },
    ...(grouped ? { grouping: "adjacent-headings-1" } : {}),
    countInputTokens: (r) => Buffer.byteLength(JSON.stringify([r.prompt, r.schema])),
  }
  return { setup, normalization, capacity }
}

async function measure(normalization: NormalizationRevision, grouped: boolean) {
  const input = scenario(normalization, grouped)
  const { setup } = input
  const groups = wholeBookGroups(setup, normalization)
  const {
    originals,
    current,
    proposal,
    measure: inspect,
  } = await packing({ ...input, cap: 64, used: 0 })
  function summary(result: typeof current) {
    const sizes = envelopeSizes()
    const ids: string[] = []
    const repair =
      Buffer.byteLength(
        JSON.stringify(
          `${JSON.stringify({ schemaRepair: { format: "json-only", issues: [{ code: "invalid-json", path: [] }] } })}\n`,
        ),
      ) - 2
    let peakMap = 0,
      peakVerification = 0,
      peakOutput = 0
    if (result.kind !== "ready")
      return {
        groups: groups.length,
        windows: result.requiredWindows,
        ordered: 0,
        limited: 1,
        ...sizes,
        peakMap,
        peakVerification,
        peakOutput,
      }
    const windows = result.windows.map((w) => plannedWindowOriginals(originals, w.ranges ?? [w]))
    const ordered =
      validBatchPartition(originals, windows) &&
      result.windows.every((w) => {
        const report = inspect(w)
        if (!report.fits || !report.checks) return false
        ids.push(report.groupId)
        const { representativeMap, representativeFindings } = report.checks
        sizes.measuredMessages += 3
        sizes.mapBytes += report.serializedBytes
        sizes.omissionBytes += representativeMap.serializedBytes
        sizes.findingBytes += representativeFindings.serializedBytes
        sizes.repairOverflows += [
          report.reserved,
          representativeMap.bytes,
          representativeFindings.bytes,
        ].filter((bytes) => bytes + repair > input.capacity.maxRequestBytes).length
        peakMap = Math.max(peakMap, report.reserved)
        peakVerification = Math.max(
          peakVerification,
          report.checks.representativeMap.bytes,
          report.checks.representativeFindings.bytes,
        )
        peakOutput = Math.max(peakOutput, report.checks.outputBytes)
        return true
      })
    if (grouped && ordered) recordRoot(sizes, ids)
    return {
      groups: groups.length,
      windows: windows.length,
      ordered: Number(ordered),
      limited: 0,
      ...sizes,
      peakMap,
      peakVerification,
      peakOutput,
    }
  }
  return { baseline: summary(current), comparison: summary(proposal) }
}

export function budget(windows: number, images: number, grouped: boolean) {
  const parents = grouped && windows > 2 ? Math.ceil(windows / 2) : 0
  const reading = (maxFindingBatches: number) => {
    const value = wholeBookAllowance({
      windows,
      cap: 64,
      used: 0,
      verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches },
    })
    return value.plannedAttempts - value.reservedLaterAttempts + parents * 2
  }
  const minimumReadingAttempts = reading(1)
  const costs = {
    packed: minimumReadingAttempts / 2,
    sections: 1,
    images,
    followUps: 0,
    recovery: null,
    validation: null,
    sharedCap: null,
    prior: { probe: 0, recovery: 0, checks: 0, other: 0, uncertain: 0 },
  }
  const journey = sizeJourney(costs)
  const imageAttempts = journey.stages.slice(0, 2).reduce((sum, s) => sum + s.attempts, 0)
  const twoSections = sizeJourney({ ...costs, sections: 2, followUps: 1 })
  return {
    parents,
    ...scenarios(windows, images, grouped),
    minimumReadingAttempts,
    imageAttempts,
    earlyBlocked: Number(images > 0),
    minimumTotal: journey.reserved,
    minimumShortfall: journey.shortfall,
    twoSectionTotal: twoSections.reserved,
    omissionChecks: windows,
    minimumFindingChecks: windows + 1,
    earlyShortfall: Math.max(0, imageAttempts - 64),
    fourBatchTotal: journey.reserved - minimumReadingAttempts + reading(NORMAL_MAX_FINDING_BATCHES),
    missingRepairs: journey.missingRepairs,
    unknownInputs: journey.unknown.length,
    cap: 64,
    companionFloor: 12,
  }
}

export async function privatePlan(
  source: NormalizationRevision,
  images: number,
  directory: string,
) {
  const safe = proxy(source)
  const { baseline: ordinary } = await measure(safe, false)
  const { baseline: grouped, comparison } = await measure(safe, true)
  const alternative = budget(comparison.windows, images, true)
  const recursive = await recursiveReport(source, scenario(safe, true), { directory, images })
  return {
    ...recursive,
    comparisonWindows: comparison.windows,
    comparisonRootFloorBytes: comparison.rootFloorBytes,
    comparisonRootOversize: comparison.rootOversize,
    comparisonStressAttempts: alternative.stressAttempts,
    comparisonMeasuredMessages: comparison.measuredMessages,
    comparisonUnmeasuredMessages: alternative.stressCalls - comparison.measuredMessages,
    comparisonMapBytes: comparison.mapBytes,
    comparisonOmissionBytes: comparison.omissionBytes,
    comparisonFindingBytes: comparison.findingBytes,
    comparisonRepairOverflows: comparison.repairOverflows,
    ordinaryStressAttempts: budget(ordinary.windows, images, false).stressAttempts,
    comparisonOrdered: comparison.ordered,
    comparisonLimited: comparison.limited,
    comparisonImageAttempts: alternative.imageAttempts,
    comparisonTotal: alternative.minimumTotal,
    comparisonShortfall: alternative.minimumShortfall,
    comparisonMap: comparison.peakMap,
    comparisonCheck: comparison.peakVerification,
    ordinaryGroups: ordinary.groups,
    ordinaryWindows: ordinary.windows,
    ordinaryOrdered: ordinary.ordered,
    ordinaryLimited: ordinary.limited,
    ordinaryMinimum: budget(ordinary.windows, images, false).minimumTotal,
    ...grouped,
    ...budget(grouped.windows, images, true),
    windowLimit: 128,
    requestLimit: 32000,
    outputLimit: 6000,
    liveMeter: 0,
    priorKnown: 0,
    priceKnown: 0,
  }
}
