import { expect, it } from "vitest"
import { measure } from "./ten35/measure.ts"

it("F9 measures both inline requests without assuming output proof or a final book", () => {
  const { early, recoveredBookMeasurement } = measure()
  expect(recoveredBookMeasurement).toBeNull()
  expect(early).toMatchObject({
    pixels: 64,
    raw: 140,
    encoded: 188,
    interpret: { bytes: 511, framing: 323, inputTokens: null, outputTokens: null },
    check: { bytes: 632, framing: 415, candidateBytes: 29, inputTokens: null, outputTokens: null },
    proposed: { reservations: 2, repairs: 0 },
    admission: false,
  })
  expect(early.unknown).toContain("provider-frame")
})

it("F9 reports the overrun including serialization, not just base64", () => {
  const { control } = measure()
  expect(control).toMatchObject({
    encoded: 34440,
    interpret: { bytes: 34763, excess: 2763 },
    check: { bytes: 34884, excess: 2884 },
    admission: false,
  })
})

it("F3/F8 separates the partial-text floor from any recovery-inclusive estimate", () => {
  const report = measure()
  expect(report.historical).toMatchObject({ windows: 15, reserved: 106, cap: 64, shortfall: 42 })
  expect(report.admission).toBe(false)
})

it("F3 charges prior uncertainty and other commitments once without repeating completed images", () => {
  const { baseline } = measure()
  expect(baseline).toMatchObject({ used: 5, remaining: 52, reserved: 48, admission: false })
  expect(baseline.unknown).toContain("prior-terminal")
  expect(baseline.stages).toContainEqual({ stage: "recovery", calls: 0, attempts: 0, sample: null })
})

it("F4 recalculates independently for more output, revision work and competing holds", () => {
  const report = measure()
  expect(report.outputGrowth).toMatchObject({ reserved: 54, shortfall: 2, admission: false })
  expect(report.revision).toMatchObject({ reserved: 58, shortfall: 6, admission: false })
  expect(report.concurrent).toMatchObject({ remaining: 47, shortfall: 1, admission: false })
  expect(report.baseline.shortfall).toBe(0)
})
