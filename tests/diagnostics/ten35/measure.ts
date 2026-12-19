import { crc32, deflateSync } from "node:zlib"
import { BATCHED_VERIFICATION_VERSION, localToolInput } from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { sizeJourney } from "../../../packages/generation/src/journey-sizing.ts"
import { wholeBookAllowance } from "../../../packages/generation/src/whole-book-budget.ts"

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

export function patchFrame(side: number, checking = false) {
  const png = syntheticPng(side)
  const candidate = { text: '灰色 "patch"\n' }
  const request = localToolInput("chatgpt-subscription", {
    model: "synthetic-only",
    prompt: checking
      ? "Compare the candidate to the patch. 検証"
      : "Synthetic grayscale patch. 検査",
    schema: checking
      ? {
          type: "object",
          properties: {
            verdict: { enum: ["supported", "contradicted", "uncertain"] },
            reason: { type: "string" },
          },
          required: ["verdict", "reason"],
        }
      : { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  })
  const input = request.input
  if (!input) throw new TypeError("Expected local input")
  const image = { type: "fixture-png", bytes: png.toString("base64") }
  const params = { ...request, input: [...input, image], ...(checking ? { candidate } : {}) }
  const method = checking ? "fixture/check" : "fixture/interpret"
  const frame = JSON.stringify({ jsonrpc: "2.0", id: checking ? 2 : 1, method, params })
  const measured = Buffer.byteLength(`${frame}\n`)
  const candidateBytes = checking ? Buffer.byteLength(JSON.stringify(candidate)) : 0
  const sample = {
    bytes: measured,
    candidateBytes,
    framing: measured - image.bytes.length - candidateBytes,
    excess: Math.max(0, measured - MAX_PROVIDER_REQUEST_BYTES),
    inputTokens: null,
    outputTokens: null,
  }
  return { png, input, image, measured, sample } as const
}

function envelopes(side: 8 | 160) {
  const { png, image, sample } = patchFrame(side)
  return {
    admission: false,
    pixels: side * side,
    raw: png.length,
    encoded: image.bytes.length,
    expansion: image.bytes.length - png.length,
    ceiling: MAX_PROVIDER_REQUEST_BYTES,
    interpret: sample,
    check: patchFrame(side, true).sample,
    unknown: [
      "image-protocol",
      "pixel-limit",
      "provider-frame",
      "context",
      "output-limit",
      "quota",
    ],
  } as const
}

const verification = { version: BATCHED_VERIFICATION_VERSION, maxFindingBatches: 1 } as const
const cap = 64
const prior = { probe: 1, recovery: 1, checks: 1, other: 1, uncertain: 1 } as const
const base = { windows: 5, sections: 1, images: 0, otherHolds: 3 } as const

// Independent snapshots, never additive. Only outstanding work enters the plan.
function scenario(input: Readonly<Record<keyof typeof base, number>>) {
  const { windows, sections, images, otherHolds } = input
  const reading = { maps: windows, synthesis: 1, omissions: windows, findings: windows + 1 }
  const packed = Object.values(reading).reduce((sum, n) => sum + n, 0)
  const sharedCap = 60
  const journey = sizeJourney({
    packed,
    sections,
    images,
    followUps: 1,
    recovery: null,
    validation: null,
    prior,
    sharedCap: sharedCap - otherHolds,
  })
  return { ...journey, reading, sharedCap, otherHolds } as const
}

export function measure() {
  const windows = 15
  const floor = wholeBookAllowance({ windows, verification, used: 0, cap })
  const reserved = floor.plannedAttempts
  return {
    scope: "offline-synthetic-only",
    admission: false,
    authorizedAttempts: 0,
    recoveredBookMeasurement: null,
    early: { ...envelopes(8), proposed: { reservations: 2, repairs: 0 } },
    control: envelopes(160),
    historical: { windows, reserved, cap: floor.cap, shortfall: reserved - floor.remaining },
    baseline: scenario(base),
    outputGrowth: scenario({ ...base, sections: 2 }),
    revision: scenario({ ...base, windows: 6, images: 1 }),
    concurrent: scenario({ ...base, otherHolds: 8 }),
  } as const
}

if (import.meta.main) process.stdout.write(`${JSON.stringify(measure())}\n`)
