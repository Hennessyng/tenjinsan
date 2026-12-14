import { crc32 } from "node:zlib"

const signature = Buffer.from("89504e470d0a1a0a", "hex")

function validMetadata(name: string, body: Buffer) {
  switch (name) {
    case "sRGB":
      return body.length === 5 && body.readUInt8(4) <= 3
    case "gAMA":
      return body.length === 8 && body.readUInt32BE(4) > 0 && body.readUInt32BE(4) <= 0x7fffffff
    case "pHYs":
      return (
        body.length === 13 &&
        body.readUInt8(12) <= 1 &&
        body.readUInt32BE(4) <= 0x7fffffff &&
        body.readUInt32BE(8) <= 0x7fffffff
      )
    default:
      return false
  }
}

export function pngInventory(input: Uint8Array) {
  const bytes = Buffer.from(input)
  if (bytes.length < 57 || !bytes.subarray(0, 8).equals(signature)) return "unsupported"
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  let offset = 8
  let data = 0
  let started = false
  const metadata = new Set<string>()
  for (let chunks = 0; chunks < 256 && offset + 12 <= bytes.length; chunks++) {
    const length = bytes.readUInt32BE(offset)
    const end = offset + 8 + length
    if (end + 4 > bytes.length) return "unsupported"
    const body = bytes.subarray(offset + 4, end)
    if (crc32(body) !== bytes.readUInt32BE(end)) return "unsupported"
    const name = body.toString("latin1", 0, 4)
    offset = end + 4
    if (!chunks) {
      if (name !== "IHDR" || length !== 13 || !width || !height) return "unsupported"
      if (width > 4096 || height > 4096 || width * height > 4_194_304) return "over-limit"
      if (body[12] !== 8 || ![0, 2, 4, 6].includes(body[13] ?? -1)) return "unsupported"
      if (body[14] || body[15] || body[16]) return "unsupported"
    } else if (name === "IDAT") {
      started = true
      data += length
    } else if (name === "IEND" && !length && data && offset === bytes.length) {
      return { width, height }
    } else {
      if (started || metadata.has(name) || !validMetadata(name, body)) return "unsupported"
      metadata.add(name)
    }
  }
  return "unsupported"
}
