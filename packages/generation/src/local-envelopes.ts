import {
  BATCHED_VERIFICATION_VERSION,
  type NormalizationRevision,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import {
  localRequestBytes,
  MAX_PROVIDER_REQUEST_BYTES,
  type StructuredRequest,
} from "@reading-studio/providers"
import { batchOriginals } from "./batched-verification-source.ts"
import { bookMapRequest } from "./book-map-request.ts"
import { prepareBookMapScope } from "./book-map-scope.ts"
import { plannedWindowOriginals, verificationSamples } from "./verification-room.ts"
import { WHOLE_BOOK_VERSION } from "./whole-book-scope.ts"

function measures() {
  return { count: 0, total: 0, max: 0, repairMax: 0, over: 0, repairsOver: 0 }
}

function add(row: ReturnType<typeof measures>, request: StructuredRequest) {
  const bytes = localRequestBytes("chatgpt-subscription", request)
  const schemaRepair = { format: "json-only", issues: [{ code: "invalid-json", path: [] }] }
  const prefix = JSON.stringify({ schemaRepair })
  const repair = localRequestBytes("chatgpt-subscription", {
    ...request,
    prompt: `${prefix}\n${request.prompt}`,
  })
  row.count++
  row.total += bytes
  row.max = Math.max(row.max, bytes)
  row.repairMax = Math.max(row.repairMax, repair)
  row.over += Number(bytes > MAX_PROVIDER_REQUEST_BYTES)
  row.repairsOver += Number(repair > MAX_PROVIDER_REQUEST_BYTES)
}

export function localEnvelopes(setup: StudySetupRevision, normalization: NormalizationRevision) {
  const { analysis } = setup
  if (
    analysis.provider !== "chatgpt-subscription" ||
    analysis.analysisPromptVersion !== WHOLE_BOOK_VERSION ||
    analysis.purpose ||
    !analysis.processing?.plan ||
    analysis.processing.plan.length > 32 ||
    normalization.resources.length > 256
  )
    return null
  let units = 0
  let blocks = 0
  for (const resource of normalization.resources) {
    if (resource.status !== "included") continue
    for (const block of resource.blocks) {
      units += block.text.length
      if (++blocks > 512 || units > 131072) return null
    }
  }
  const plan = prepareBookMapScope(setup, normalization)
  if (plan.kind !== "ready" || !plan.windows.length || plan.windows.length > 32) return null
  const map = measures()
  const omission = measures()
  const findings = measures()
  const input = { setup, normalization }
  const batched = analysis.processing.synthesisVersion === BATCHED_VERIFICATION_VERSION
  const originals = batched ? batchOriginals(input) : []
  for (const window of plan.windows) {
    add(map, bookMapRequest(setup, normalization, window))
    if (!batched || !window.groupId) continue
    const sample = verificationSamples(input, {
      originals: plannedWindowOriginals(originals, window.ranges ?? [window]),
      groupId: window.groupId,
    })
    if (!sample) continue
    add(omission, sample.request("map-omission", sample.mapFindings))
    add(findings, sample.request("window-findings", sample.findings))
  }
  return { map, omission, findings, transport: null, synthesis: null, citation: null }
}
