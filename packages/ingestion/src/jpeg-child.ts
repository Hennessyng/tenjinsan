import type { decode } from "jpeg-js"

const entry = process.argv[4]
if (!entry) throw new Error("Missing JPEG decoder")
const jpeg: { decode: typeof decode } = (await import(entry)).default

const chunks: Buffer[] = []
let length = 0
for await (const chunk of process.stdin) {
  length += chunk.length
  if (length > 1_048_576) throw new RangeError("Oversized JPEG")
  chunks.push(chunk)
}
const image = jpeg.decode(Buffer.concat(chunks), {
  tolerantDecoding: false,
  useTArray: true,
  formatAsRGBA: false,
  maxResolutionInMP: 0.262144,
  maxMemoryUsageInMB: 16,
})
if (image.width !== Number(process.argv[2]) || image.height !== Number(process.argv[3]))
  throw new RangeError("JPEG dimension mismatch")
process.stdout.write(image.data)
