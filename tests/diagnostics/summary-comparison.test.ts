import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"
import { adapt, assertionDigest, examples, fingerprint } from "../e2e/summary-adapter.ts"
import { compare } from "../e2e/summary-comparison.ts"
import { summaryEpub } from "../e2e/summary-process-documents.ts"

function sixRuns() {
  return ["before", "after"].flatMap((phase) =>
    (["healthy", "malformed", "regression"] as const).map((scenario) => {
      const rejected = scenario === "malformed" || (scenario === "regression" && phase === "before")
      return {
        phase,
        scenario,
        run: randomUUID(),
        input: fingerprint(summaryEpub, examples()[scenario]),
        assertions: assertionDigest(),
        dispatch: 1,
        attempts: 1,
        shape: scenario === "malformed" ? "empty-object" : rejected ? "scope-v1" : "epub-v1",
        events: [
          "import",
          "review",
          "send",
          "dispatch",
          rejected ? "response-invalid" : "response-valid",
          rejected ? "reader-error" : "read",
          "restart",
          "offline",
          rejected ? "replay-invalid" : "replay-valid",
        ].map((code, ms) => ({ code, ms })),
      }
    }),
  )
}

it("maps legacy scope without altering the negative or healthy controls", () => {
  const { healthy, malformed, regression } = examples()
  expect(adapt(regression, "before")).not.toEqual(healthy)
  expect(adapt(regression, "after")).toEqual(healthy)
  for (const control of [healthy, malformed])
    expect(adapt(control, "after")).toEqual(adapt(control, "before"))
})
it("accepts only a complete repair with matching controls", () => {
  const runs = sixRuns()
  expect(compare(runs).status).toBe("pass")
  expect(compare(runs.slice(1)).status).toBe("fail")
  expect(compare(runs.map((row) => ({ ...row, assertions: "f".repeat(64) }))).status).toBe("fail")
  expect(
    compare(
      runs.map((row) => ({
        ...row,
        input: row.scenario === "healthy" ? "b".repeat(64) : row.input,
      })),
    ).status,
  ).toBe("fail")
  for (const patch of [
    { input: "f".repeat(64) },
    { assertions: "b".repeat(64) },
    { events: [] },
    { dispatch: 2 },
    { attempts: 2 },
    { run: runs[0]?.run },
    { shape: "empty-object" },
    { scenario: "healthy" },
  ]) {
    expect(compare([...runs.slice(0, 5), { ...runs[5], ...patch }]).status).toBe("fail")
  }
})
it("rejects untrusted diagnostics without reflecting them", () => {
  const marker = "PRIVATE_DIAGNOSTIC_SENTINEL"
  for (const patch of [
    { reason: marker },
    { run: marker },
    { events: [{ code: marker, ms: 0 }] },
  ]) {
    const runs = sixRuns()
    const report = compare([{ ...runs[0], ...patch }, ...runs.slice(1)])
    expect(JSON.stringify(report).includes(marker)).toBe(false)
    expect(report.status).toBe("fail")
  }
})
