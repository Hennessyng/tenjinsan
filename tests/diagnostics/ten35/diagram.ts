import { createHash } from "node:crypto"
import { crc32, deflateSync } from "node:zlib"

export const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex")

function chunk(name: string, data: Buffer) {
  const size = Buffer.alloc(4)
  size.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(name), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([size, body, checksum])
}

export function diagram(depth: 1 | 8 = 1) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(256)
  header.writeUInt32BE(160, 4)
  header[8] = depth
  const stride = 32 * depth + 1
  const pixels = Buffer.alloc(160 * stride, 255)
  for (let y = 0; y < 160; y++) pixels[y * stride] = 0
  function ink(x: number, y: number) {
    if (depth === 8) {
      pixels[y * stride + 1 + x] = 0
      return
    }
    const slot = y * stride + 1 + (x >> 3)
    pixels[slot] = pixels.readUInt8(slot) & ~(128 >> (x % 8))
  }
  const glyphs = {
    A: [14, 17, 17, 31, 17, 17, 17],
    B: [30, 17, 17, 30, 17, 17, 30],
    C: [15, 16, 16, 16, 16, 16, 15],
    D: [30, 17, 17, 17, 17, 17, 30],
  }
  function node(x: number, y: number, label: keyof typeof glyphs) {
    for (let i = -21; i <= 21; i++) {
      for (const edge of [-21, 21]) {
        ink(x + i, y + edge)
        ink(x + edge, y + i)
      }
    }
    glyphs[label].forEach((bits, row) => {
      for (let i = 0; i < 20; i++) {
        if (bits & (16 >> (i >> 2))) {
          for (let j = 0; j < 4; j++) ink(x - 10 + i, y - 14 + row * 4 + j)
        }
      }
    })
  }
  node(40, 36, "C")
  node(216, 36, "A")
  node(40, 124, "D")
  node(216, 124, "B")
  for (let i = -1; i <= 1; i++) {
    for (let x = 64; x <= 192; x++) ink(x, 36 + i)
    for (let y = 60; y <= 100; y++) ink(216 + i, y)
  }
  for (let i = 0; i < 14; i++) {
    for (let j = -i; j <= i; j++) {
      ink(192 - i, 36 + j)
      ink(216 + j, 100 - i)
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", depth === 1 ? deflateSync(pixels, { level: 0 }) : deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

export function shapes() {
  const width = 640
  const height = 320
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const stride = width * 3 + 1
  const pixels = Buffer.alloc(height * stride, 255)
  for (let y = 0; y < height; y++) {
    pixels[y * stride] = 0
    for (let x = 0; x < width; x++) {
      const offset = y * stride + 1 + 3 * x
      if ((x - 160) ** 2 + (y - 160) ** 2 <= 100 ** 2) pixels.writeUIntBE(0xef2020, offset, 3)
      if (x >= 380 && x < 580 && y >= 60 && y < 260) pixels.writeUIntBE(0x144fff, offset, 3)
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
