import { z } from "zod"
import { evaluatorControls } from "./ten29/evaluator-controls-v1.ts"

const thresholds = {
  inventory: 1,
  recovery: 1,
  falseAccept: 0.05,
  falseReject: 0.05,
  contributions: 1,
  answers: 0.95,
  claims: 0.98,
  index: 1,
  recall: 0.9,
  coverage5: 0.9,
  reciprocal5: 0.8,
  definitions: 0.95,
  abstention: 1,
  requiredEvidence: 1,
  edgePrecision: 0.98,
  edgeRecall: 0.9,
  guidance: 1,
  tasks: 0.9,
  exports: 1,
  privacy: 1,
} as const

const name = z.string().regex(/^[a-zA-Z0-9_-]+$/u)
const fraction = z.number().min(0).max(1)
const exposureRegister = z.strictObject({ freezeId: name, families: z.array(name) })
const ranked = new Set(["recall", "coverage5", "reciprocal5"])
const cellPlan = z.strictObject({
  format: z.enum(["epub", "docx", "txt", "pdf"]),
  language: z.enum(["en", "ja", "en-ja", "ja-en", "mixed"]),
  category: name,
  band: z.enum(["short", "long"]).optional(),
  metric: name.refine((key): key is keyof typeof thresholds => Object.hasOwn(thresholds, key)),
  planned: z.number().int().min(20),
  runs: z.union([z.literal(1), z.literal(3)]),
})
const observation = z.strictObject({
  id: name,
  family: name,
  value: fraction.nullable(),
  relevantCount: z.number().int().positive().optional(),
  reader: name.optional(),
  lexical: fraction.optional(),
  vector: fraction.optional(),
  veto: z
    .enum([
      "material-loss",
      "distortion",
      "unsupported",
      "critical-accept",
      "privacy",
      "stale",
      "wrong-edition",
      "missing-required",
    ])
    .optional(),
})
const review = z.strictObject({
  readers: z.tuple([name, name]),
  keyAuthors: z.array(name).min(1),
  contributors: z.array(name).min(1),
  blinded: z.boolean(),
  qualified: z.boolean(),
  bilingual: z.boolean(),
  sealed: z.boolean(),
  originalInspected: z.boolean(),
  halfWidth95: fraction.nullable(),
  disputes: z.array(
    z.strictObject({
      id: name,
      adjudicator: name.optional(),
      reason: z.string().trim().min(1).optional(),
    }),
  ),
})
const sample = z.strictObject({
  cell: z.string(),
  run: z.number().int().min(1).max(3),
  split: z.enum(["synthetic", "pilot", "tuning", "held-out"]),
  observations: z.array(observation),
  terminal: z.enum(["complete", "unknown"]).optional(),
  usage: z.enum(["known", "unknown"]).optional(),
  review: review.optional(),
})
const batch = z.strictObject({ plan: z.array(cellPlan).min(1), samples: z.array(sample) })
type Plan = z.infer<typeof cellPlan>
type Sample = z.infer<typeof sample>

function blindGaps(item: Sample, plan: Plan, exposed: ReadonlySet<string>) {
  const gaps = []
  if (item.observations.some((o) => exposed.has(o.family))) gaps.push("exposed family")
  const panel = item.review
  if (!panel) return [...gaps, "missing review"]
  const roles = [...panel.readers, ...panel.keyAuthors, ...panel.contributors]
  if (new Set(roles).size !== roles.length) gaps.push("reviewer conflict")
  if (!panel.blinded || !panel.sealed) gaps.push("unsealed or unblinded")
  const paired = !["en", "ja"].includes(plan.language)
  if (!panel.qualified || (paired && !panel.bilingual)) gaps.push("competence")
  if (!panel.originalInspected) gaps.push("original not inspected")
  if (panel.halfWidth95 === null || panel.halfWidth95 > 0.05) gaps.push("precision")
  const ids = new Set(item.observations.map((o) => o.id))
  for (const dispute of panel.disputes) {
    if (
      !ids.delete(dispute.id) ||
      !dispute.adjudicator ||
      !dispute.reason ||
      roles.includes(dispute.adjudicator)
    )
      gaps.push("unresolved dispute")
  }
  return gaps
}

function score(
  plan: Plan,
  sample: Sample | undefined,
  exposure: { readonly known: ReadonlySet<string>; readonly freezeId: string | null },
) {
  const values = sample?.observations ?? []
  const unavailable: string[] = []
  const families = new Map<string, number>()
  const readers = new Set<string>()
  const vetoes: string[] = []
  const blockers: string[] = []
  const { metric, planned } = plan
  const retrieval = ranked.has(metric)
  const answerable = retrieval || metric === "requiredEvidence" || metric === "definitions"
  if (answerable !== Boolean(plan.band)) throw new TypeError("Invalid retrieval band")
  const lowerBetter = metric === "falseAccept" || metric === "falseReject"
  let numerator = 0
  let lexical = 0
  let vector = 0
  let paired = 0
  for (const row of values) {
    const band =
      row.relevantCount === undefined ? undefined : row.relevantCount <= 5 ? "short" : "long"
    if (band !== plan.band) throw new TypeError("Relevant set outside planned band")
    if (row.veto || (metric === "requiredEvidence" && row.value === 0)) vetoes.push(row.id)
    if (row.value === null) {
      unavailable.push(row.id)
      continue
    }
    if (!retrieval && !Number.isInteger(row.value)) throw new TypeError("Expected binary outcome")
    families.set(row.family, (families.get(row.family) ?? 0) + 1)
    if (row.reader) readers.add(row.reader)
    numerator += row.value
    if (row.lexical !== undefined && row.vector !== undefined) {
      paired++
      lexical += row.lexical
      vector += row.vector
    }
  }
  const denominator = values.length - unavailable.length
  if (denominator !== planned) blockers.push("missing observations")
  if (families.size < 3) blockers.push("family count")
  if (metric === "tasks" && readers.size < planned) blockers.push("reader count")
  if (retrieval && paired !== denominator) blockers.push("missing baseline")
  if (sample?.split === "held-out") {
    if (!exposure.freezeId) blockers.push("missing exposure register")
    blockers.push(...blindGaps(sample, plan, exposure.known))
  }
  const threshold = thresholds[metric]
  const rate = denominator ? numerator / denominator : null
  const worse = retrieval && paired === denominator && numerator < Math.max(lexical, vector)
  const missed = rate !== null && (lowerBetter ? rate > threshold : rate < threshold)
  const unknown =
    sample?.terminal === "unknown" ||
    sample?.usage === "unknown" ||
    (sample?.split === "held-out" && (!sample.terminal || !sample.usage))
  function disposition() {
    if (!sample) return "not run"
    if (vetoes.length) return "failed"
    if (unknown) return "unknown"
    if (blockers.length) return "blocked"
    return missed || worse ? "failed" : "meets threshold"
  }
  return {
    status: disposition(),
    eligibility: sample?.split === "held-out" ? "unverified held-out claim" : "development only",
    releaseEligible: false,
    band: plan.band ?? null,
    unavailable,
    split: sample?.split ?? null,
    numerator,
    denominator,
    planned,
    threshold,
    lowerBetter,
    score: rate,
    vetoes,
    blockers,
    families: families.size,
    familyCounts: Object.fromEntries(families),
    readers: readers.size,
    disputed: sample?.review?.disputes.length ?? null,
    baselines:
      retrieval && paired && paired === denominator
        ? { lexical: lexical / paired, vector: vector / paired }
        : null,
  }
}

export function offlineReport(input: unknown, frozenExposure?: unknown) {
  const { plan, samples } = batch.parse(input)
  const register = exposureRegister.optional().parse(frozenExposure)
  const exposed = new Set<string>(evaluatorControls.map((control) => control.family))
  for (const family of register?.families ?? []) exposed.add(family)
  const exposure = { known: exposed, freezeId: register?.freezeId ?? null }
  for (const item of samples) {
    if (item.split !== "held-out") for (const row of item.observations) exposed.add(row.family)
  }
  const indexed = new Map<string, Sample>()
  for (const item of samples) {
    const key = `${item.cell}/${item.run}`
    if (
      indexed.has(key) ||
      new Set(item.observations.map((o) => o.id)).size !== item.observations.length
    )
      throw new TypeError("Duplicate run or observation")
    indexed.set(key, item)
  }
  const rows = []
  const seen = new Set<string>()
  for (const entry of plan) {
    const base = [entry.format, entry.language, entry.category, entry.metric].join("/")
    const cell = entry.band ? `${base}/${entry.band}` : base
    if (seen.has(cell)) throw new TypeError("Duplicate planned cell")
    seen.add(cell)
    for (let run = 1; run <= entry.runs; run++) {
      const key = `${cell}/${run}`
      const item = indexed.get(key)
      if (item && item.observations.length > entry.planned)
        throw new TypeError("Extra observations")
      indexed.delete(key)
      rows.push({ cell, run, ...score(entry, item, exposure) })
    }
  }
  if (indexed.size) throw new TypeError("Unplanned cell or run")
  return {
    protocol: "1.1",
    exposureFreeze: exposure.freezeId,
    approval: "TEN-31 event 55: protocol only",
    missingMetrics: Object.keys(thresholds).filter((key) => !plan.some((p) => p.metric === key)),
    readiness: {
      datasetAndMatrix: "not approved",
      pilot: "not run",
      reviewerIndependence: "unverified",
      scores: "not approved",
    },
    evidence: "synthetic only",
    independentReview: "not run",
    live: "not run",
    sameBook: "not run",
    release: "blocked",
    rows,
  } as const
}
