import { createHash } from "node:crypto"
import { RecoveryAsset } from "@reading-studio/contracts"
import { ArchiveError } from "./archive-policy.ts"
import { jpegInventory } from "./jpeg-inventory.ts"
import { NormalizationError, reference } from "./normalize-xml.ts"
import { pngInventory } from "./png-inventory.ts"

export function imagePath(resource: string, src: string) {
  if (src.length > 1024 || /%|#|:|\\|(^|\/)\.\.(\/|$)/u.test(src)) return null
  try {
    return reference(resource, src).path
  } catch (error) {
    if (error instanceof NormalizationError) return null
    throw error
  }
}

export function epubAssets(
  files: ReadonlyMap<string, Uint8Array>,
  items: Iterable<{ readonly path: string; readonly media: string }>,
) {
  const manifest = new Map<string, string>()
  for (const item of items) manifest.set(item.path, manifest.has(item.path) ? "" : item.media)
  const assets: RecoveryAsset[] = []
  let remaining = 8 * 1_048_576
  function inspect(resource: string, src: string | undefined) {
    if (!src) return { state: "unavailable" }
    const path = imagePath(resource, src)
    if (!path) return { state: "unsafe" }
    const bytes = files.get(path)
    if (!bytes?.length || !manifest.has(path)) return { state: "unavailable" }
    if (bytes.length > Math.min(remaining, 1_048_576)) return { state: "over-limit" }
    const media = manifest.get(path)
    if (media !== "image/png" && media !== "image/jpeg") return { state: "unsupported" }
    remaining -= bytes.length
    const dimensions = media === "image/jpeg" ? jpegInventory(bytes) : pngInventory(bytes)
    if (typeof dimensions === "string") return { state: dimensions }
    const digest = createHash("sha256").update(bytes).digest("hex")
    return { state: "unreviewed", path, digest, bytes: bytes.length, dimensions }
  }
  function record(resource: string, src: string | undefined) {
    if (assets.length >= 256) throw new ArchiveError("limit-exceeded")
    assets.push(
      RecoveryAsset.parse({ order: assets.length + 1, resource, ...inspect(resource, src) }),
    )
  }
  return { assets, record }
}
