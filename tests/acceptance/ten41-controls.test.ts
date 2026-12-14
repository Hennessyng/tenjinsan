import { expect, it } from "vitest"
import { type EvaluatorControl, evaluatorControls } from "./ten29/evaluator-controls-v1.ts"
import { exerciseEvaluatorControl } from "./ten29/evaluator-path-fixture.ts"
import { inspectControls } from "./ten41-controls.ts"
import { offlineReport } from "./ten41-scoring.ts"

it("exposes critical false passes when original availability substitutes for support", async () => {
  // Deliberately weak baseline over real offline verification inputs, not a judge.
  const availability = new Map<EvaluatorControl["id"], boolean>()
  for (const control of evaluatorControls) {
    const { audit } = await exerciseEvaluatorControl(control)
    availability.set(control.id, audit.missingParts.length === 0)
  }

  const report = inspectControls(availability)
  const category = "availability-only"
  const plan = ["falseAccept", "falseReject"].map((metric) => ({
    format: "epub",
    language: "en",
    category,
    metric,
    planned: 20,
    runs: 1,
  }))
  const samples = plan.map(({ metric }) => ({
    cell: `epub/en/${category}/${metric}`,
    split: "synthetic",
    run: 1,
    observations: evaluatorControls.flatMap(({ id, family }) => {
      const faithful = id === "faithful-concise-immaterial-omission"
      if (faithful !== (metric === "falseReject")) return []
      const critical = report.criticalMisses.includes(id)
      return [
        {
          id,
          family,
          value: Number(critical || report.rejected.includes(id)),
          ...(critical ? { veto: "critical-accept" } : {}),
        },
      ]
    }),
  }))
  const diagnostic = offlineReport({ plan, samples })
  expect(diagnostic.rows).toMatchObject([
    { status: "failed", numerator: 4, denominator: 5, vetoes: report.criticalMisses },
    { status: "blocked", numerator: 0, denominator: 1 },
  ])
  console.info(JSON.stringify({ calibration: report, diagnostic }))

  expect(report).toMatchObject({
    falseAccept: { errors: 4, observed: 5, rate: 0.8 },
    falseReject: { errors: 0, observed: 1, rate: 0 },
    criticalMisses: [
      "accurate-quote-false-conclusion",
      "missing-exception",
      "invented-crosschapter-link",
      "flattened-disagreement",
    ],
    disposition: "critical miss",
    comparison: null,
  })
}, 60000)

it("keeps a single critical pass visible despite agreement elsewhere", () => {
  const primary = new Map(evaluatorControls.map(({ id }) => [id, id === "missing-exception"]))
  const comparison = new Map(primary)
  comparison.set("missing-exception", false)

  const report = inspectControls(primary, comparison)

  expect(report).toMatchObject({
    falseAccept: { errors: 1, observed: 5, rate: 0.2 },
    falseReject: { errors: 1, observed: 1, rate: 1 },
    comparison: { paired: 6, disagreements: ["missing-exception"] },
    disposition: "critical miss",
  })
})

it("keeps absent negatives out of rates and prevents a partial clean result", () => {
  const report = inspectControls(new Map([["faithful-concise-immaterial-omission", true]]))

  expect(report).toMatchObject({
    falseAccept: { errors: 0, observed: 0, rate: null },
    missing: 5,
    disposition: "incomplete",
  })
})

it("reports only a diagnostic match even with perfect scripted decisions", () => {
  const decisions = new Map(
    evaluatorControls.map(({ id }) => [id, id === "faithful-concise-immaterial-omission"]),
  )

  expect(inspectControls(decisions)).toMatchObject({
    disposition: "controls match",
    release: "blocked",
    independentReview: "not run",
  })
})
