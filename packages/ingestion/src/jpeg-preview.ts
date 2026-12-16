import { execFile } from "node:child_process"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import { jpegInventory } from "./jpeg-inventory.ts"

function baseline(bytes: Buffer) {
  const segments = [bytes.subarray(0, 2)]
  let components = 0
  for (let pos = 2; pos + 4 <= bytes.length; ) {
    const marker = bytes.readUInt8(pos + 1)
    const end = pos + 2 + bytes.readUInt16BE(pos + 2)
    if (marker === 0xc0) components = bytes.readUInt8(pos + 9)
    if (marker === 0xda) {
      if (!components || bytes[pos + 4] !== components) return null
      for (let i = end; i < bytes.length - 2; i++) {
        if (bytes[i] === 255 && bytes[++i] !== 0) return null
      }
      return Buffer.concat([...segments, bytes.subarray(pos)])
    }
    if ([0xc0, 0xc4, 0xdb].includes(marker)) segments.push(bytes.subarray(pos, end))
    else if (marker !== 0xfe && (marker < 0xe0 || marker > 0xef || marker === 0xee)) return null
    pos = end
  }
  return null
}

function chunk(type: string, data: Buffer) {
  const result = Buffer.alloc(12 + data.length)
  result.writeUInt32BE(data.length)
  result.write(type, 4, 4, "ascii")
  data.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
  return result
}

function rgbPng(rgb: Buffer, width: number, height: number) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const stride = width * 3
  const rows = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++)
    rgb.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64")
}

export async function jpegPreview(bytes: Buffer, timeout = 1500) {
  const size = jpegInventory(bytes)
  if (
    typeof size === "string" ||
    size.width > 1024 ||
    size.height > 1024 ||
    size.width * size.height > 262144
  )
    return null
  const input = baseline(bytes)
  if (!input) return null
  const { width, height } = size
  const child = fileURLToPath(new URL("./jpeg-child.ts", import.meta.url))
  const entry = import.meta.resolve("jpeg-js")
  const dependency = dirname(fileURLToPath(entry))
  const args = [
    "--permission",
    `--allow-fs-read=${child}`,
    `--allow-fs-read=${dependency}`,
    "--max-old-space-size=48",
    "--max-semi-space-size=2",
    "--disable-proto=throw",
    child,
    String(width),
    String(height),
    entry,
  ]
  const limit = width * height * 3
  const pixels = await new Promise<Buffer | null>((resolve) => {
    const proc = execFile(
      process.execPath,
      args,
      {
        cwd: dependency,
        env: {},
        encoding: "buffer",
        timeout: Math.min(1500, Math.max(1, timeout)),
        killSignal: "SIGKILL",
        maxBuffer: Math.max(limit, 4096),
      },
      (error, stdout) => {
        resolve(!error && stdout.length === limit ? stdout : null)
      },
    )
    proc.stdin?.on("error", () => proc.kill("SIGKILL"))
    proc.stdin?.end(input)
  })
  return pixels ? { ...size, png: rgbPng(pixels, width, height) } : null
}
