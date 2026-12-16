import type { NormalizationRevision } from "@reading-studio/contracts"
import { BATCHED_VERIFICATION_VERSION } from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import { wholeBookAllowance } from "../../packages/generation/src/whole-book-budget.ts"
import type { localDiscovery } from "./ten31-private-discovery.ts"
import type { privatePlan } from "./ten31-private-plan.ts"

export function textFloor(textBytes: number) {
  if (!Number.isSafeInteger(textBytes) || textBytes <= 0)
    throw new RangeError("Missing source bytes")
  const minimumWindows = Math.ceil(textBytes / Math.min(32000, MAX_PROVIDER_REQUEST_BYTES))
  const { plannedAttempts: attemptFloor, cap } = wholeBookAllowance({
    windows: minimumWindows,
    used: 0,
    cap: 64,
    verification: { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 },
  })
  return { textBytes, minimumWindows, attemptFloor, impossible: Number(attemptFloor > cap) }
}

export function classify(source: NormalizationRevision, uses: number) {
  const result = {
    imageDeclarations: 0,
    emptyDeclarations: 0,
    structuralLoss: 0,
    unclassified: 0,
    excludedProse: 0,
    otherMedia: 0,
    removedMarkup: 0,
    unresolvedUses: uses - (source.assets ?? []).filter((a) => a.state === "unreviewed").length,
  }
  for (const { reason } of source.omissions ?? []) {
    if (reason === "removed:img") result.imageDeclarations++
    else if (reason === "empty-text") result.emptyDeclarations++
    else if (reason === "outside-spine") result.excludedProse++
    else if (reason.endsWith("-content") || reason === "missing-resource") result.structuralLoss++
    else if (
      [
        "non-text",
        "removed:svg",
        "removed:audio",
        "removed:video",
        "removed:object",
        "removed:source",
      ].includes(reason)
    )
      result.otherMedia++
    else if (
      [
        "removed:script",
        "removed:style",
        "removed:template",
        "removed:meta",
        "removed:link",
      ].includes(reason)
    )
      result.removedMarkup++
    else result.unclassified++
  }
  return result
}

type Evidence = ReturnType<typeof classify> &
  ReturnType<typeof localDiscovery> &
  Awaited<ReturnType<typeof privatePlan>> & {
    partial: number
    assetMismatches: number
    images: number
    spine: number
    upstreamNonempty: number
    imageOnly: number
    extractionMisses: number
    normalizationLoss: number
    matches: number
    textLoss: number
    headingLoss: number
    orderOrRole: number
    missing: number
    undeclared: number
    outsideLoss: number
    admission: number
  }
export function proseCovered(e: Evidence) {
  return (
    e.upstreamNonempty > 0 &&
    e.spine === e.upstreamNonempty + e.imageOnly &&
    e.emptyDeclarations === e.imageOnly &&
    e.matches === e.upstreamNonempty &&
    !(
      e.extractionMisses ||
      e.normalizationLoss ||
      e.excludedProse ||
      e.otherMedia ||
      e.removedMarkup ||
      e.textLoss ||
      e.headingLoss ||
      e.orderOrRole ||
      e.missing ||
      e.undeclared ||
      e.outsideLoss ||
      e.structuralLoss ||
      e.unclassified ||
      e.assetMismatches
    )
  )
}
export function readiness(e: Evidence, c: ReturnType<Storage["counts"]>) {
  const inventory = proseCovered(e)
  const complete = inventory && !e.partial && !e.images && !e.unresolvedUses
  const planned = complete && e.ordered === 1 && !e.limited && !e.minimumShortfall
  const feasible =
    planned &&
    e.admission === 1 &&
    !!e.liveMeter &&
    !!e.priorKnown &&
    !!e.priceKnown &&
    !e.missingRepairs &&
    !e.unknownInputs
  const read = feasible && c.analyses > 0 && c.attempts > 0
  const faithful = read && c.evidenceReports > 0
  const indexed =
    !!e.persistedIndex && !e.indexLimited && e.passages > 0 && e.navigable === e.passages
  const selfProbe =
    indexed &&
    e.selfQueries > 0 &&
    e.selfHybridFound === e.selfQueries &&
    e.selfLexicalFound === e.selfQueries &&
    !e.brokenLinks
  const integrity =
    indexed &&
    !!e.graphStored &&
    e.linkedEdges > 0 &&
    !e.invalidEdges &&
    e.linkedEdges === e.candidates
  const reviewed = integrity && e.acceptedEdges === e.candidates
  const oriented = faithful && reviewed && c.questions > 0
  const directed = oriented && c.answers > 0 && c.briefs > 0 && c.outlines > 0
  const visual = directed && c.lessons > 0 && c.privacyReviews > 0
  const exported = visual && c.publications > 0 && c.artifacts >= 2
  return {
    ten32: Number(inventory),
    ten33: Number(complete),
    ten34: Number(planned),
    ten35: Number(feasible),
    ten36: Number(read),
    ten37: Number(faithful),
    ten38: Number(indexed),
    ten39SelfProbe: Number(selfProbe),
    ten39: 0,
    graphIntegrity: Number(integrity),
    ten40: Number(reviewed),
    ten41: 0,
    ten42: Number(oriented),
    ten43: Number(directed),
    ten44: Number(visual),
    ten45: Number(exported),
    ten46: 0,
  }
}
