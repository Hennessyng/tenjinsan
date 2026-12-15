import { inflateSync } from "node:zlib"
import { expect, it } from "vitest"
import { jpegPreview } from "../src/jpeg-preview.ts"
import { syntheticJpeg } from "./fixtures.ts"

it("rebuilds only RGB pixels without comment or APP metadata", async () => {
  const data = syntheticJpeg()
  expect(data.includes("SYNTHETIC-METADATA")).toBe(true)
  const app = Buffer.from([255, 225, 0, 8, 69, 120, 105, 102, 0, 0])
  const result = await jpegPreview(Buffer.concat([data.subarray(0, 2), app, data.subarray(2)]))
  if (!result) throw new Error("Missing JPEG preview")
  const png = Buffer.from(result.png, "base64")
  expect(png.includes("SYNTHETIC-METADATA")).toBe(false)
  expect(png.includes("Exif")).toBe(false)
  expect(png.readUInt32BE(33) + 57).toBe(png.length)
  const rows = inflateSync(png.subarray(41, -16), { maxOutputLength: 1168 })
  expect(rows[1]).toBeLessThan(5)
  expect(rows.at(-1)).toBeGreaterThan(250)
})

it("refuses malformed and oversized images and recovers after a forced deadline", async () => {
  const original = syntheticJpeg()
  const scan = original.indexOf(Buffer.from([255, 218]))
  const cut = scan + 2 + original.readUInt16BE(scan + 2)
  const corrupt = Buffer.concat([original.subarray(0, cut), Buffer.from([1, 255, 217])])
  for (const bad of [
    corrupt,
    original.subarray(0, -2),
    Buffer.concat([original, Buffer.from("tail")]),
    syntheticJpeg(1025),
    syntheticJpeg(513, 512),
    Buffer.alloc(1048577),
  ])
    expect(await jpegPreview(bad)).toBeNull()
  expect(await jpegPreview(original, 1)).toBeNull()
  expect(await jpegPreview(original)).toMatchObject({ width: 24, height: 16 })
})
