import { inflateSync } from "node:zlib"
import { diagram } from "./diagram.ts"
import { agrees } from "./example-key.ts"
import type { Reading } from "./frames.ts"

export function pinnedPixels() {
  const png = diagram()
  return inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)), { maxOutputLength: 160 * 33 })
}

export function directionsMatch(pixels: Buffer) {
  if (pixels.length !== 160 * 33) return false
  const black = (x: number, y: number) =>
    (pixels.readUInt8(y * 33 + (x >> 3) + 1) & (128 >> (x % 8))) === 0
  const arrows: Reading["arrows"] = []
  for (const horizontal of [true, false]) {
    for (let depth = 0; depth < 14; depth++) {
      for (let across = -14; across <= 14; across++) {
        const ink = horizontal ? black(192 - depth, 36 + across) : black(216 + across, 100 - depth)
        const expected = Math.abs(across) <= Math.max(1, depth)
        if (ink !== expected) return false
      }
    }
    arrows.push(horizontal ? ["C", "A"] : ["A", "B"])
  }
  return agrees({ labels: ["A", "B", "C", "D"], arrows, isolated: ["D"], uncertain: false })
}
