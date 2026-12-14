import { z } from "zod"
import type { Stage } from "./frames.ts"

export const Scenario = z.enum([
  "match",
  "flipped",
  "missing-isolate",
  "wrong-verdict",
  "duplicate",
  "extra",
  "changed-case",
  "no-exception",
  "no-first-consent",
  "expired",
  "changed-image",
  "extra-field",
  "prior-use",
  "pending-use",
  "uncertain-use",
  "cancel-before",
  "restart-before",
  "tighter-limit",
  "no-second-consent",
  "reused-consent",
  "changed-candidate",
  "oversized-check",
  "revoked",
  "budget-drift",
  "uncertain",
  "refusal",
  "invalid",
  "extra-answer-field",
  "oversized-answer",
  "oversized-frame",
  "timeout",
  "no-terminal",
  "no-usage",
  "cancel-during",
  "restart-between",
  "crash-first",
  "crash-check",
  "check-timeout",
  "check-missing-usage",
  "check-cancel",
  "check-uncertain",
  "check-refusal",
  "check-invalid",
  "check-oversized",
  "check-terminal",
  "changed-check-image",
  "expired-check",
  "reordered",
  "wrong-check",
  "check-frame",
])
export type Scenario = z.infer<typeof Scenario>

export function scriptedReply(scenario: Scenario, stage: Stage) {
  const second = stage === "check"
  const fault = (first: Scenario, last: Scenario) => scenario === (second ? last : first)
  const arrows = [
    ["C", "A"],
    ["A", "B"],
  ]
  const labels = ["A", "B", "C", "D"]
  if (scenario === "flipped" || (second && scenario === "wrong-check")) arrows[0] = ["A", "C"]
  if (scenario === "extra") arrows.push(["C", "B"])
  if (scenario === "duplicate") labels.push("D")
  if (scenario === "changed-case") labels[0] = "a"
  if (scenario === "reordered") {
    labels.reverse()
    arrows.reverse()
  }
  const json = JSON.stringify({
    labels,
    arrows,
    isolated: scenario === "missing-isolate" ? [] : ["D"],
    uncertain: fault("uncertain", "check-uncertain"),
    ...(second ? { verdict: scenario === "wrong-verdict" ? "mismatch" : "match" } : {}),
    ...(scenario === "extra-answer-field" ? { secret: "synthetic-canary" } : {}),
  })
  const answer = fault("invalid", "check-invalid") ? "{" : json
  const text = fault("oversized-answer", "check-oversized") ? "森".repeat(700) : answer
  const terminal = !fault("no-terminal", "check-terminal")
  const usage = fault("no-usage", "check-missing-usage") ? null : 1
  const padding = fault("oversized-frame", "check-frame") ? " ".repeat(32000) : ""
  return {
    text,
    terminal,
    usage,
    frame: Buffer.from(`${JSON.stringify({ text, terminal, usage })}${padding}\n`),
    elapsed: fault("timeout", "check-timeout") ? 60000 : 10,
    cancelled: fault("cancel-during", "check-cancel"),
    refusal: fault("refusal", "check-refusal"),
    crash: fault("crash-first", "crash-check"),
  }
}
