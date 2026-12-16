import { spawnSync } from "node:child_process"
import { expect, it, vi } from "vitest"
import { rootFloor } from "./ten31-envelope.ts"
import { aggregate, run } from "./ten31-private.ts"
import { select } from "./ten31-private-audit.ts"
import { budget } from "./ten31-private-plan.ts"
import { worksheet } from "./ten31-scenarios.ts"

it("blocks direct selection outside a sandbox and rejects non-fixture roots", async () => {
  expect(await select(process.cwd(), true, "nonexistent-control.epub")).toBeNull()
})

it("charges prior use exactly once and does not drop repairs when a hypothetical budget is short", () => {
  const input = {
    windows: 9,
    images: 2,
    sections: 2,
    grouped: true,
    batches: 4,
    prior: 3,
    followUps: 1,
    budget: 158,
  }
  expect(worksheet(input)).toMatchObject({ reserved: 156, repairs: 78, shortfall: 1, admission: 0 })
  expect(worksheet({ ...input, budget: 2048 })).toMatchObject({ shortfall: 0, admission: 0 })
  expect(() => worksheet({ ...input, batches: 5 })).toThrow()
  expect(() => worksheet({ ...input, prior: -1 })).toThrow()
  expect(() => worksheet({ ...input, windows: 129 })).toThrow()
})

it("requires sandbox-exec even for a failed selection, never retries directly", () => {
  const spawn = vi.fn(() => ({ status: 1, stdout: "" }))
  vi.stubEnv("TEN31_LOCAL", "yes")
  vi.stubEnv("TEN31_SELECTION", "canary.epub")
  const previous = process.argv
  try {
    process.argv = [process.execPath, "audit", "--local-exposed-only"]
    expect(run(spawn)).not.toBeNull()
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledWith(
      "/usr/bin/sandbox-exec",
      expect.arrayContaining([expect.stringContaining("(deny network*)")]),
      expect.objectContaining({ input: "canary.epub" }),
    )
  } finally {
    process.argv = previous
    vi.unstubAllEnvs()
  }
})

it("splits grouped initial calls and repair slots without turning a larger worksheet into a grant", () => {
  expect(budget(9, 2, true)).toMatchObject({
    cap: 64,
    minimumTotal: 88,
    fourBatchTotal: 148,
    baseCalls: 44,
    repairSlots: 44,
    stressCalls: 78,
    stressAttempts: 156,
    recoveryCalls: 2,
    validationCalls: 2,
    mapCalls: 9,
    parentCalls: 5,
    rootCalls: 1,
    omissionCalls: 9,
    windowCheckCalls: 36,
    rootCheckCalls: 4,
    graphCalls: 1,
    followUpCalls: 1,
    briefCalls: 1,
    outlineCalls: 1,
    rereadCalls: 2,
    lessonCalls: 2,
    visualCalls: 2,
    supportedPreflight: 0,
    tokenUsageKnown: 0,
    providerMessagesKnown: 0,
    authorizedAttempts: 0,
  })
})

it("keeps the ordered comparison and supported capacity separate", () => {
  expect(aggregate(JSON.stringify({ admission: 1, authorizedAttempts: 1000 }))).toBeNull()
  expect(budget(1, 0, false)).toMatchObject({
    parentCalls: 0,
    earlyProofCalls: 0,
    earlyProofRepairs: 0,
    authorizedAttempts: 0,
  })
})

it("counts only mandatory parent and map fields even before synthesis text", () => {
  expect(rootFloor([])).toBe(0)
  expect(
    rootFloor(Array.from({ length: 109 }, (_, i) => `group-${String(i).padStart(64, "0")}`)),
  ).toBeGreaterThan(32000)
})

it.runIf(process.platform === "darwin")(
  "refuses a traversal selector without leaking it through the launcher",
  () => {
    const result = spawnSync(
      process.execPath,
      ["tests/diagnostics/ten31-private.ts", "--local-exposed-only"],
      { env: { TEN31_LOCAL: "yes", TEN31_SELECTION: "../denied.epub" }, encoding: "utf8" },
    )
    expect(result.status).toBe(1)
    expect(JSON.parse(result.stdout)).toEqual({ failed: 1, stage: 1 })
  },
)
