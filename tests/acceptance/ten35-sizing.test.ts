import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { expect, it } from "vitest"
import { sizeJourney } from "../../packages/generation/src/journey-sizing.ts"
import { patchFrame } from "../diagnostics/ten35/measure.ts"

for (const side of [8, 160]) {
  const { png, input, image, measured } = patchFrame(side)

  const sizes = [png.length, image.bytes.length, measured].join("/")
  it(`measures ${side}px: raw/encoded/frame bytes ${sizes} without dispatch`, () => {
    expect(input.map(({ type }) => type)).toEqual(["text"])
    expect(measured > MAX_PROVIDER_REQUEST_BYTES).toBe(side === 160)
    expect(measured).toBeGreaterThan(image.bytes.length)
    const images = { bytes: measured, inputTokens: null, outputTokens: 512 }
    const report = sizeJourney({ ...example, recovery: images, validation: images })
    expect(report).toMatchObject({
      reserved: 70,
      remaining: 55,
      shortfall: 15,
      oversized: side === 160 ? ["recovery", "validation"] : [],
      admission: false,
    })
  })
}

const example = {
  packed: 23,
  sections: 2,
  images: 1,
  followUps: 1,
  recovery: null,
  validation: null,
  sharedCap: 60,
  prior: { probe: 1, recovery: 1, checks: 1, other: 1, uncertain: 1 },
}

it("distinguishes a missing or changed repair frame from a measured overrun", () => {
  const before = sizeJourney(example)
  expect(before).toMatchObject({ missingRepairs: 35, admission: false })
  const inputs = {
    ...example,
    repairs: [{ stage: "recovery", call: 1, frame: "重".repeat(11000) }],
  }
  const first = sizeJourney(inputs)
  expect(first.oversized).toContain("repair:recovery:1")
  expect(first).toMatchObject({ missingRepairs: 34, reserved: 70, admission: false })
  const changed = sizeJourney({
    ...inputs,
    repairs: [{ stage: "recovery", call: 1, frame: "量".repeat(11000) }],
    expected: first.identity,
  })
  expect(changed.unknown).toContain("changed-plan")
  expect(changed.identity).not.toBe(first.identity)
  expect(JSON.stringify(first)).not.toContain("重")
  expect(() =>
    sizeJourney({ ...inputs, repairs: [...inputs.repairs, ...inputs.repairs] }),
  ).toThrow()
})

it("flags missing and replaced image inputs even at identical size", () => {
  const first = sizeJourney(example)
  expect(first.unknown).toContain("image-inputs")
  const image = { frame: "A", asset: "a".repeat(64), revision: "test-1" }
  const prior = sizeJourney({ ...example, imageInputs: [image] })
  const changed = sizeJourney({
    ...example,
    expected: prior.identity,
    imageInputs: [{ ...image, frame: "B" }],
  })
  expect(changed.unknown).toContain("changed-plan")
  const larger = sizeJourney({ ...example, imageInputs: [{ ...image, frame: "a".repeat(32001) }] })
  expect(larger.oversized).toContain("image:1")
})

it("does not hide unknown stages or treat a local reserve as final admission", () => {
  const result = sizeJourney({ ...example, images: 0, sections: 1, packed: 5 })
  expect(result).toMatchObject({ reserved: 24, shortfall: 0, admission: false })
  expect(result.unknown).toContain("visualCheck")
  expect(() => sizeJourney({ ...example, sections: -1 })).toThrow()
})
