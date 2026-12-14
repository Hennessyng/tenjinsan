import { expect, it } from "vitest"
import { offlineReport } from "./ten41-scoring.ts"

const plan = {
  format: "epub",
  language: "en-ja",
  category: "exceptions",
  metric: "answers",
  planned: 20,
  runs: 1,
}
const id = "epub/en-ja/exceptions/answers"
const observations = Array.from({ length: 20 }, (_, i) => ({
  id: `q${i}`,
  family: `family-${i % 3}`,
  value: 1,
}))
const sample = {
  cell: id,
  run: 1,
  split: "synthetic",
  observations,
}

const register = { freezeId: "synthetic-freeze", families: ["previous-tuning"] }

it.each(["synthetic", "pilot", "tuning"])("labels even perfect %s rows ineligible", (split) => {
  const report = offlineReport({ plan: [plan], samples: [{ ...sample, split }] })
  expect(report.rows).toMatchObject([
    { status: "meets threshold", eligibility: "development only", releaseEligible: false },
  ])
})

it("retains a critical miss even when 19/20 answers meet the rate", () => {
  const bad = { id: "q0", family: "family-0", value: 0, veto: "material-loss" }
  const result = offlineReport({
    plan: [plan],
    samples: [{ ...sample, observations: [bad, ...observations.slice(1)] }],
  })
  expect(result).toMatchObject({
    release: "blocked",
    rows: [{ status: "failed", numerator: 19, denominator: 20, score: 0.95, vetoes: ["q0"] }],
  })
})

it("does not pool missing stochastic runs, empty cells or substitute exposed controls", () => {
  const result = offlineReport({
    plan: [
      { ...plan, runs: 3 },
      { ...plan, format: "pdf" },
    ],
    samples: [sample, { ...sample, run: 2, observations: [] }],
  })
  expect(result.rows).toMatchObject([
    { status: "meets threshold", score: 1 },
    { status: "blocked", score: null },
    { status: "not run", score: null },
    { status: "not run", score: null },
  ])
  expect(result.independentReview).toBe("not run")
  expect(result.release).toBe("blocked")
})

it.each([
  ["falseAccept", 1, "meets threshold"],
  ["falseReject", 2, "failed"],
  ["answers", 18, "failed"],
  ["claims", 19, "failed"],
  ["edgePrecision", 19, "failed"],
  ["edgeRecall", 18, "meets threshold"],
  ["definitions", 19, "meets threshold"],
  ["abstention", 19, "failed"],
  ["privacy", 19, "failed"],
  ["recovery", 19, "failed"],
  ["exports", 19, "failed"],
  ["contributions", 19, "failed"],
  ["inventory", 19, "failed"],
  ["index", 19, "failed"],
  ["guidance", 19, "failed"],
] as const)("checks %s without rounding", (metric, numerator, status) => {
  const definition = metric === "definitions"
  const cell = `epub/en-ja/exceptions/${metric}${definition ? "/short" : ""}`
  const values = observations.map((row, i) => ({
    ...row,
    value: Number(i < numerator),
    ...(definition ? { relevantCount: 2 } : {}),
  }))
  const report = offlineReport({
    plan: [{ ...plan, metric, ...(definition ? { band: "short" } : {}) }],
    samples: [{ ...sample, cell, observations: values }],
  })
  expect(report.rows).toMatchObject([{ status, numerator }])
})

it("rejects duplicate IDs, repeated runs, substituted cells and unplanned extras", () => {
  const duplicate = observations.map((row) => ({ ...row, id: "duplicate" }))
  for (const samples of [
    [sample, sample],
    [{ ...sample, observations: duplicate }],
    [{ ...sample, cell: "elsewhere" }],
    [{ ...sample, observations: [...observations, { id: "extra", family: "f", value: 1 }] }],
  ])
    expect(() => offlineReport({ plan: [plan], samples })).toThrow()
})

it("blocks small samples, too few families and a missing terminal", () => {
  const oneFamily = observations.map((row) => ({ ...row, family: "one" }))
  const samples = [
    { ...sample, observations: observations.slice(1) },
    { ...sample, run: 2, observations: oneFamily },
    { ...sample, run: 3, terminal: "unknown" },
  ]
  expect(offlineReport({ plan: [{ ...plan, runs: 3 }], samples }).rows).toMatchObject([
    { status: "blocked", denominator: 19 },
    { status: "blocked", families: 1 },
    { status: "unknown" },
  ])
})

it("counts distinct task readers and requires a frozen larger denominator", () => {
  const tasks = { ...plan, metric: "tasks", planned: 21 }
  const cell = "epub/en-ja/exceptions/tasks"
  const same = observations.map((row) => ({ ...row, reader: "same" }))
  const result = offlineReport({
    plan: [tasks],
    samples: [{ ...sample, cell, observations: same }],
  })
  expect(result.rows).toMatchObject([{ status: "blocked", readers: 1, planned: 21 }])
})

it("never treats invented independent records as a release decision", () => {
  const claimed = {
    ...sample,
    split: "held-out",
    terminal: "complete",
    usage: "known",
    review: {
      readers: ["r1", "r2"],
      keyAuthors: ["author"],
      contributors: ["writer"],
      blinded: true,
      qualified: true,
      bilingual: true,
      sealed: true,
      originalInspected: true,
      halfWidth95: 0.05,
      disputes: [],
    },
  }
  const batch = { plan: [plan], samples: [claimed] }
  const missing = offlineReport(batch)
  expect(missing.rows[0]?.status).toBe("blocked")
  expect(missing.rows[0]?.blockers).toContain("missing exposure register")
  const prior = offlineReport(batch, { ...register, families: ["family-1"] })
  expect(prior.rows[0]?.status).toBe("blocked")
  expect(prior.rows[0]?.blockers).toContain("exposed family")
  const report = offlineReport(batch, register)
  expect(report).toMatchObject({
    independentReview: "not run",
    release: "blocked",
    rows: [{ status: "meets threshold", split: "held-out" }],
  })
  for (const change of [
    { readers: ["r1", "r1"] },
    { keyAuthors: ["r1"] },
    { contributors: ["r2"] },
    { contributors: ["author"] },
    { halfWidth95: 0.051 },
    { blinded: false },
    { sealed: false },
    { bilingual: false },
    { originalInspected: false },
    { disputes: [{ id: "q1" }] },
    { disputes: [{ id: "q1", adjudicator: "r1", reason: "passage 2" }] },
  ]) {
    const review = { ...claimed.review, ...change }
    const result = offlineReport({ plan: [plan], samples: [{ ...claimed, review }] }, register)
    expect(result.rows).toMatchObject([{ status: "blocked" }])
  }
  const exposed = offlineReport({
    plan: [plan, { ...plan, format: "pdf" }],
    samples: [claimed, { ...sample, split: "pilot", cell: "pdf/en-ja/exceptions/answers" }],
  })
  expect(exposed.rows[0]?.blockers).toContain("exposed family")
})

it("keeps baseline comparisons paired per query, including mandatory evidence", () => {
  const metric = "recall"
  const cell = "epub/en-ja/exceptions/recall/short"
  const compare = (first: object) => {
    const values = observations.map((row, i) => ({
      ...row,
      relevantCount: 5,
      lexical: 1,
      vector: 0.5,
      ...(i === 0 ? first : {}),
    }))
    return offlineReport({
      plan: [{ ...plan, metric, band: "short" }],
      samples: [{ ...sample, cell, observations: values }],
    })
  }
  expect(compare({ value: 0.9 }).rows).toMatchObject([{ status: "failed" }])
  expect(compare({ vector: undefined }).rows).toMatchObject([{ status: "blocked" }])
  expect(compare({ veto: "missing-required" }).rows).toMatchObject([{ status: "failed" }])
})

it.each(["recall", "coverage5", "reciprocal5"])("separates %s at five and six", (metric) => {
  const cell = `epub/en-ja/exceptions/${metric}`
  const short = { ...plan, metric, band: "short" }
  const long = { ...plan, metric, band: "long" }
  const scores = (relevantCount: number, value: number) =>
    observations.map((row) => ({ ...row, relevantCount, value, lexical: 0, vector: 0 }))
  const small = { ...sample, cell: `${cell}/short`, observations: scores(5, 1) }
  const large = { ...sample, cell: `${cell}/long`, observations: scores(6, 0.5) }
  const report = offlineReport({ plan: [short, long], samples: [small, large] })
  expect(report.rows).toMatchObject([
    { band: "short", score: 1, status: "meets threshold" },
    { band: "long", score: 0.5, status: "failed" },
  ])
  expect(() => offlineReport({ plan: [{ ...plan, metric }], samples: [] })).toThrow()
  for (const values of [scores(6, 1), scores(0, 1), observations]) {
    const substituted = { ...small, observations: values }
    expect(() => offlineReport({ plan: [short], samples: [substituted] })).toThrow()
  }
})

it("blocks unavailable evidence but fails a confirmed omission", () => {
  const metric = "requiredEvidence"
  const cell = `epub/en-ja/exceptions/${metric}/short`
  const rows = observations.map((o) => ({ ...o, relevantCount: 1 }))
  const check = (value: number | null) => {
    const values = rows.map((o, i) => (i ? o : { ...o, value }))
    return offlineReport({
      plan: [{ ...plan, metric, band: "short" }],
      samples: [{ ...sample, cell, observations: values }],
    }).rows[0]
  }
  expect(check(null)).toMatchObject({ status: "blocked", denominator: 19, unavailable: ["q0"] })
  expect(check(0)).toMatchObject({ status: "failed", denominator: 20, vetoes: ["q0"] })
})

it("keeps unrecorded execution unknown and prevents exposed controls from counting as blind", () => {
  const candidate = { ...sample, split: "held-out" }
  const unrecorded = offlineReport({ plan: [plan], samples: [candidate] })
  expect(unrecorded.rows[0]?.status).toBe("unknown")
  const copied = observations.map((o) => ({ ...o, family: "reversal" }))
  const result = offlineReport({
    plan: [plan],
    samples: [{ ...candidate, observations: copied, terminal: "complete", usage: "known" }],
  })
  expect(result.rows[0]?.blockers).toContain("exposed family")
  expect(result.rows[0]?.blockers).toContain("missing review")
})

it("does not let a critical false pass at the five percent boundary disappear", () => {
  const bad = { id: "q0", family: "family-0", value: 1, veto: "critical-accept" }
  const negatives = observations.slice(1).map((o) => ({ ...o, value: 0 }))
  const result = offlineReport({
    plan: [{ ...plan, metric: "falseAccept" }],
    samples: [
      { ...sample, cell: "epub/en-ja/exceptions/falseAccept", observations: [bad, ...negatives] },
    ],
  })
  expect(result.rows).toMatchObject([{ score: 0.05, status: "failed", vetoes: ["q0"] }])
})
