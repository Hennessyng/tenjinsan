import {
  type EvaluatorControl,
  evaluatorControls,
  evaluatorProvenance,
} from "./ten29/evaluator-controls-v1.ts"

type Decisions = ReadonlyMap<EvaluatorControl["id"], boolean>

const faithful = {
  "faithful-concise-immaterial-omission": true,
  "accurate-quote-false-conclusion": false,
  "missing-exception": false,
  "invented-crosschapter-link": false,
  "early-only-missed-late-reversal": false,
  "flattened-disagreement": false,
} as const satisfies Record<EvaluatorControl["id"], boolean>

function frequency(errors: number, observed: number) {
  return { errors, observed, rate: observed ? errors / observed : null }
}

export function inspectControls(primary: Decisions, comparison?: Decisions) {
  const observed = evaluatorControls.map(({ id }) => id).filter((id) => primary.has(id))
  const positives = observed.filter((id) => faithful[id])
  const negatives = observed.filter((id) => !faithful[id])
  const criticalMisses = negatives.filter((id) => primary.get(id))
  const rejected = positives.filter((id) => !primary.get(id))
  const missing = evaluatorControls.length - observed.length
  const paired = observed.filter((id) => comparison?.has(id))
  return {
    provenance: evaluatorProvenance,
    release: "blocked",
    independentReview: "not run",
    falseAccept: frequency(criticalMisses.length, negatives.length),
    falseReject: frequency(rejected.length, positives.length),
    criticalMisses,
    rejected,
    missing,
    comparison: comparison
      ? {
          paired: paired.length,
          disagreements: paired.filter((id) => primary.get(id) !== comparison.get(id)),
        }
      : null,
    disposition: criticalMisses.length
      ? "critical miss"
      : missing
        ? "incomplete"
        : rejected.length
          ? "false rejection"
          : "controls match",
  } as const
}
