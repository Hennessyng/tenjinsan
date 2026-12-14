import { crc32, deflateSync } from "node:zlib"
import { localToolInput } from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { expect, it } from "vitest"
import { sizeJourney } from "../../packages/generation/src/journey-sizing.ts"

function chunk(name: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(name), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

function syntheticPng(side: number) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side)
  header.writeUInt32BE(side, 4)
  header[8] = 8
  const rows = Buffer.alloc((side + 1) * side)
  for (let i = 0; i < rows.length; i++) if (i % (side + 1)) rows[i] = i % 256
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

for (const side of [8, 160]) {
  const png = syntheticPng(side)
  const request = localToolInput("chatgpt-subscription", {
    model: "synthetic-only",
    prompt: "Synthetic grayscale patch. 検査",
    schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  })
  const input = request.input
  if (!input) throw new TypeError("Expected local input")
  const image = { type: "fixture-png", bytes: png.toString("base64") }
  const params = { ...request, input: [...input, image] }
  const frame = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "fixture/interpret", params })
  const measured = Buffer.byteLength(`${frame}\n`)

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
