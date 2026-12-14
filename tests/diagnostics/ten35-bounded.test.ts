import { expect, it } from "vitest"
import { diagram, digest } from "./ten35/diagram.ts"
import { directionsMatch, pinnedPixels } from "./ten35/directions.ts"
import { frame } from "./ten35/frames.ts"
import { Ledger } from "./ten35/ledger.ts"
import { rehearse } from "./ten35/rehearsal.ts"

it.each(["horizontal", "vertical"])("rejects a reversed %s triangle before scoring", (axis) => {
  const pixels = pinnedPixels()
  expect(directionsMatch(pixels)).toBe(true)
  const original = Buffer.from(pixels)
  for (let i = 0; i < 14; i++) {
    for (let j = -13; j <= 13; j++) {
      const x = axis === "horizontal" ? 179 + i : 216 + j
      const y = axis === "horizontal" ? 36 + j : 87 + i
      const slot = y * 33 + 1 + (x >> 3)
      const bit = 128 >> (x % 8)
      const value = original.readUInt8(slot)
      pixels[slot] = Math.abs(j) <= Math.max(1, i) ? value & ~bit : value | bit
    }
  }
  expect(directionsMatch(pixels)).toBe(false)
})

it("scores two separately reviewed synthetic frames without granting live authority", async () => {
  const report = await rehearse("match")
  expect(report).toMatchObject({ outcome: "pass", starts: 2, live: false, certified: false })
  const [first, second] = report.receipts
  if (!first || !second) throw new TypeError("Missing receipts")
  expect(first.stage).toBe("interpret")
  expect(second.stage).toBe("check")
  expect(first.digest).not.toBe(second.digest)
  expect(second.bytes - first.bytes).toBe(report.delta)
  for (const item of report.receipts) {
    expect(item.bytes).toBeLessThanOrEqual(32000)
    expect(item.answerBytes).toBeGreaterThan(0)
    expect(item.receivedBytes).toBeGreaterThan(item.answerBytes)
    expect(item.usage).toBeGreaterThan(0)
  }
  console.info("Offline fixture only", report)
})

it("pins the exact synthetic bytes and excludes unrelated request fields", () => {
  const image = diagram()
  expect(digest(image)).toBe("a7324f35566fcbb14e974f90eba2bf354b5cec1ad6bfb599859937337c26d6a8")
  const first = frame()
  expect(digest(first)).toBe("1c80e2aa9fed93e26c76d403f16c0163ffd042e144c9b0bf2571abdf7e9df80d")
  const second = frame({
    labels: ["A", "B", "C", "D"],
    arrows: [
      ["C", "A"],
      ["A", "B"],
    ],
    isolated: ["D"],
    uncertain: false,
  })
  expect(digest(second)).toBe("ca984991a826ef9223209a79ed6d617bc528c6a69ccce653f586b86ca8d415f1")
  for (const bytes of [first, second]) {
    const keys = Object.keys(JSON.parse(bytes.toString()))
    expect(keys).toEqual([
      "stage",
      "image",
      "instruction",
      "schema",
      ...(bytes === first ? [] : ["candidate"]),
    ])
    expect(bytes.toString()).not.toMatch(/authorization|cookie|canary|file:|tools|history|scoring/i)
  }
})

it("denies duplicate starts and preserves an incomplete receipt after reopen", async () => {
  const ledger = await Ledger.fresh()
  try {
    const request = frame()
    const key = digest(request)
    expect(ledger.claim("interpret", key, request.length)).toBe(false)
    expect(ledger.reserve(2)).toBe(true)
    expect(ledger.claim("check", key, request.length)).toBe(false)
    expect(ledger.claim("interpret", key, request.length)).toBe(true)
    expect(ledger.claim("interpret", key, request.length)).toBe(false)
    ledger.restart()
    expect(ledger.reserve(2)).toBe(false)
    expect(ledger.claim("check", key, request.length)).toBe(false)
    expect(ledger.report("unknown").receipts).toMatchObject([{ complete: 0, usage: null }])
  } finally {
    await ledger.dispose()
  }
})

it("ignores list order but not direction", async () => {
  expect((await rehearse("reordered")).outcome).toBe("pass")
})

it.each([
  "flipped",
  "missing-isolate",
  "wrong-verdict",
  "duplicate",
  "extra",
  "changed-case",
  "wrong-check",
] as const)("scores determinate %s as wrong even if readers agree", async (scenario) => {
  expect(await rehearse(scenario)).toMatchObject({ outcome: "wrong", starts: 2 })
})

it.each([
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
] as const)("refuses %s before the first start", async (scenario) => {
  expect(await rehearse(scenario)).toMatchObject({ outcome: "unknown", starts: 0 })
})

it.each([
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
  "changed-check-image",
  "expired-check",
] as const)("blocks stage two after %s", async (scenario) => {
  const report = await rehearse(scenario)
  expect(report).toMatchObject({ outcome: "unknown", starts: 1 })
  expect(JSON.stringify(report)).not.toMatch(/canary|base64|candidate|png|labels/iu)
})

it.each([
  "crash-check",
  "check-timeout",
  "check-missing-usage",
  "check-cancel",
  "check-uncertain",
  "check-invalid",
  "check-frame",
  "check-refusal",
  "check-oversized",
  "check-terminal",
] as const)("never replays an unknown second attempt: %s", async (scenario) => {
  expect(await rehearse(scenario)).toMatchObject({ outcome: "unknown", starts: 2 })
})
