import { z } from "zod"
import { assertionDigest, examples, fingerprint } from "./summary-adapter.ts"
import { summaryEpub } from "./summary-process-documents.ts"

export const phases = ["before", "after"] as const
export const scenarios = ["healthy", "malformed", "regression"] as const
export const Code = z.enum([
  "import",
  "review",
  "send",
  "dispatch",
  "response-invalid",
  "response-valid",
  "reader-error",
  "read",
  "restart",
  "offline",
  "replay-invalid",
  "replay-valid",
])
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const Evidence = z.strictObject({
  phase: z.enum(phases),
  scenario: z.enum(scenarios),
  run: z.uuid(),
  input: digest,
  assertions: digest,
  dispatch: z.int().nonnegative(),
  attempts: z.int().nonnegative(),
  shape: z.enum(["empty-object", "scope-v1", "epub-v1"]),
  events: z.array(z.strictObject({ code: Code, ms: z.int().nonnegative() })).max(9),
})

function assess(row: z.infer<typeof Evidence>) {
  const invalid = row.shape !== "epub-v1"
  const expected = row.scenario === "malformed" ? "reader-error" : "read"
  const sequence = [
    "import",
    "review",
    "send",
    "dispatch",
    invalid ? "response-invalid" : "response-valid",
    invalid ? "reader-error" : "read",
    "restart",
    "offline",
    invalid ? "replay-invalid" : "replay-valid",
  ]
  const complete =
    row.dispatch === 1 &&
    row.attempts === 1 &&
    row.events.length === sequence.length &&
    row.events.every(
      ({ code, ms }, i) => code === sequence[i] && ms >= (row.events[i - 1]?.ms ?? 0),
    )
  const actual =
    row.events.find((e) => e.code === "read" || e.code === "reader-error")?.code ?? "not-run"
  const status = complete && actual === expected ? "pass" : "fail"
  return {
    ...row,
    expected,
    actual,
    status,
    journey: row.scenario === "malformed" ? "not-run" : status,
    complete,
    firstFailure: invalid ? "response-invalid" : null,
    lastCompleted: row.events.at(-1)?.code ?? "not-run",
    expectedDispatch: 1,
  }
}

export function compare(input: unknown) {
  const parsed = z.array(Evidence).max(6).safeParse(input)
  const rows = parsed.success ? parsed.data.map(assess) : []
  const expectedDigest = assertionDigest()
  const fixed =
    rows.length === 6 &&
    new Set(rows.map((r) => r.run)).size === 6 &&
    rows.every(
      (row, i) =>
        row.phase === phases[Math.floor(i / 3)] &&
        row.scenario === scenarios[i % 3] &&
        row.input === fingerprint(summaryEpub, examples()[row.scenario]) &&
        row.assertions === expectedDigest,
    )
  const repaired =
    fixed &&
    rows.every((row) => {
      const baseline = row.phase === "before" && row.scenario === "regression"
      const required =
        row.scenario === "malformed" ? "empty-object" : baseline ? "scope-v1" : "epub-v1"
      return row.complete && row.shape === required && row.status === (baseline ? "fail" : "pass")
    })
  return { status: repaired ? "pass" : "fail", fixed, rows }
}
