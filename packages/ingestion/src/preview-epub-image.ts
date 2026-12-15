import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { type FileHandle, open } from "node:fs/promises"
import { crc32, deflateSync, inflateSync } from "node:zlib"
import type { RecoveryAsset } from "@reading-studio/contracts"
import { DEFAULT_ARCHIVE_LIMITS } from "./archive-policy.ts"
import { epubCaption } from "./epub-caption.ts"
import { jpegPreview } from "./jpeg-preview.ts"
import { pngInventory } from "./png-inventory.ts"

function raster(bytes: Buffer) {
  const size = pngInventory(bytes)
  if (typeof size === "string" || size.width > 1024 || size.height > 1024) return null
  const channels = [1, 0, 3, 0, 2, 0, 4][bytes.readUInt8(25)]
  if (!channels || size.width * size.height > 262144) return null
  const stride = size.width * channels + 1
  const chunks: Buffer[] = []
  for (let i = 33; i < bytes.length; ) {
    const length = bytes.readUInt32BE(i)
    if (bytes.toString("latin1", i + 4, i + 8) === "IDAT")
      chunks.push(bytes.subarray(i + 8, i + 8 + length))
    i += length + 12
  }
  const limit = stride * size.height
  const rows = inflateSync(Buffer.concat(chunks), { maxOutputLength: limit })
  if (rows.length !== limit) return null
  for (let row = 0; row < limit; row += stride) {
    const filter = rows.readUInt8(row)
    if (filter > 4) return null
    rows[row] = 0
    for (let i = row + 1; filter && i < row + stride; i++) {
      const left = i > row + channels ? rows.readUInt8(i - channels) : 0
      const up = row ? rows.readUInt8(i - stride) : 0
      const corner = row && i > row + channels ? rows.readUInt8(i - stride - channels) : 0
      const a = Math.abs(up - corner)
      const b = Math.abs(left - corner)
      const c = Math.abs(left + up - 2 * corner)
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner
      const predictor = [0, left, up, Math.floor((left + up) / 2), paeth][filter]
      if (predictor === undefined) return null
      rows[i] = (rows.readUInt8(i) + predictor) & 255
    }
  }
  const payload = Buffer.concat([Buffer.from("IDAT"), deflateSync(rows)])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(payload.length - 4)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(payload))
  const clean = Buffer.concat([
    bytes.subarray(0, 33),
    length,
    payload,
    checksum,
    bytes.subarray(-12),
  ])
  return { ...size, png: clean.toString("base64") }
}

type ReadEpub = (
  file: FileHandle,
  files: Map<string, Uint8Array>,
) => Promise<{ readonly assets: readonly RecoveryAsset[] }>

export function previewImage(readEpub: ReadEpub) {
  let reading = false
  return async (path: string, edition: string, asset: RecoveryAsset) => {
    if (asset.state !== "unreviewed") return null
    if (reading) return "busy" as const
    reading = true
    try {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const hash = createHash("sha256")
        let total = 0
        for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) {
          total += chunk.length
          if (total > DEFAULT_ARCHIVE_LIMITS.compressedBytes) return null
          hash.update(chunk)
        }
        if (hash.digest("hex") !== edition) return null
        const files = new Map<string, Uint8Array>()
        const { assets } = await readEpub(file, files)
        const current = assets[asset.order - 1]
        if (
          current?.state !== "unreviewed" ||
          current.resource !== asset.resource ||
          current.digest !== asset.digest ||
          current.path !== asset.path
        )
          return null
        const bytes = files.get(current.path)
        const image =
          bytes &&
          (bytes[0] === 255 ? await jpegPreview(Buffer.from(bytes)) : raster(Buffer.from(bytes)))
        const chapter = files.get(current.resource)
        if (!image || !chapter) return null
        const ordinal = assets
          .slice(0, asset.order)
          .filter((a) => a.resource === asset.resource).length
        return { ...image, occurrence: asset.order, caption: epubCaption(chapter, ordinal) }
      } finally {
        await file.close()
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error
      return null
    } finally {
      reading = false
    }
  }
}
