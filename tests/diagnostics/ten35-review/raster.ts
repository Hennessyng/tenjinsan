import { crc32, deflateSync, inflateSync } from "node:zlib"

export const glyphs = {
  E: [31, 16, 16, 30, 16, 16, 31],
  H: [17, 17, 17, 31, 17, 17, 17],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  T: [31, 4, 4, 4, 4, 4, 4],
  X: [17, 17, 10, 4, 10, 17, 17],
  Z: [31, 1, 2, 4, 8, 16, 31],
} as const

function chunk(name: string, data: Buffer) {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(name), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([size, body, checksum])
}

export function encode(pixels: Buffer) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(256)
  header.writeUInt32BE(160, 4)
  header[8] = 1
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

export function decode(png: Buffer) {
  if (png.length !== 5348) return null
  const pixels = inflateSync(png.subarray(41, -16), { maxOutputLength: 5280 })
  if (pixels.length !== 5280 || !encode(pixels).equals(png)) return null
  for (let y = 0; y < 160; y++) if (pixels[y * 33] !== 0) return null
  return pixels
}

export function paint(pixels: Buffer, x: number, y: number, ink = true) {
  const slot = y * 33 + 1 + (x >> 3)
  const bit = 128 >> (x % 8)
  const byte = pixels.readUInt8(slot)
  pixels[slot] = ink ? byte & ~bit : byte | bit
}
