import { parentPort, workerData } from "node:worker_threads"
import { crc32, deflateSync } from "node:zlib"
import { z } from "zod"
import { pngInventory } from "../../packages/ingestion/src/png-inventory.ts"

const Fixture = z.enum(["checker", "bad-filter", "oversized", "changed"])

function chunk(name: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(name), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

function preview() {
  const fixture = Fixture.safeParse(workerData)
  if (!fixture.success) return null
  const header = Buffer.alloc(13)
  header.writeUInt32BE(fixture.data === "oversized" ? 4097 : 8)
  header.writeUInt32BE(8, 4)
  header[8] = 8
  const raw = Buffer.alloc(72)
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) raw[y * 9 + x + 1] = (x ^ y) & 2 ? 255 : 0
  }
  if (fixture.data === "bad-filter") raw[0] = 5
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
  if (fixture.data === "changed") png[49] = 128
  const info = pngInventory(png)
  if (typeof info === "string" || info.width !== 8 || info.height !== 8) return null

  // Only this fixture's single stored DEFLATE block; no general inflater or input bytes.
  const stream = png.subarray(41, 41 + png.readUInt32BE(33))
  if (stream.length !== 83 || stream.toString("hex", 0, 7) !== "7801014800b7ff") return null
  const pixels = stream.subarray(7, 79)
  if (!pixels.equals(raw)) return null
  const rows: string[] = []
  for (let y = 0; y < 8; y++) {
    if (pixels[y * 9] !== 0) return null
    let row = ""
    for (const sample of pixels.subarray(y * 9 + 1, y * 9 + 9)) {
      if (sample !== 0 && sample !== 255) return null
      row += sample === 0 ? "#" : "."
    }
    rows.push(row)
  }
  return { rows, accepted: false, dispatch: false }
}

parentPort?.postMessage(preview())
