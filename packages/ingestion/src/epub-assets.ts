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
  const limit = 8 * 1_048_576
  let inspectionBytes = 0
  let inspected = 0
  let inspectionBlocked = 0
  let recoveryBytes = 0
  let recoveryBlocked = 0
  let expandedOnlyUses = 0
  let inspectionBlockedUses = 0
  function inspect(path: string) {
    const bytes = files.get(path)
    if (!bytes?.length || !manifest.has(path)) return { cost: 0, result: { state: "unavailable" } }
    if (bytes.length > 1_048_576) return { cost: 0, result: { state: "over-limit" } }
    const media = manifest.get(path)
    if (media !== "image/png" && media !== "image/jpeg")
      return { cost: 0, result: { state: "unsupported" } }
    const cost = bytes.length
    if (inspectionBytes + cost > limit) {
      inspectionBlocked++
      return { cost, result: { state: "over-limit" } }
    }
    inspectionBytes += cost
    inspected++
    const dimensions = media === "image/jpeg" ? jpegInventory(bytes) : pngInventory(bytes)
    if (typeof dimensions === "string") return { cost, result: { state: dimensions } }
    const digest = createHash("sha256").update(bytes).digest("hex")
    return { cost, result: { state: "unreviewed", path, digest, bytes: cost, dimensions } }
  }
  const cache = new Map<string, ReturnType<typeof inspect>>()
  function occurrence(resource: string, src: string | undefined) {
    if (!src) return { state: "unavailable" }
    const path = imagePath(resource, src)
    if (!path) return { state: "unsafe" }
    const entry = cache.get(path) ?? inspect(path)
    cache.set(path, entry)
    if (entry.result.state === "over-limit") inspectionBlockedUses++
    recoveryBytes += entry.cost
    if (entry.cost && recoveryBytes > limit) {
      recoveryBlocked++
      if (entry.result.state !== "over-limit") expandedOnlyUses++
      return { state: "over-limit" }
    }
    return entry.result
  }
  function record(resource: string, src: string | undefined) {
    if (assets.length >= 256) throw new ArchiveError("limit-exceeded")
    assets.push(
      RecoveryAsset.parse({ order: assets.length + 1, resource, ...occurrence(resource, src) }),
    )
  }
  const accounting = () => ({
    inspected,
    inspectionBytes,
    inspectionBlocked,
    recoveryBytes,
    recoveryExcess: Math.max(0, recoveryBytes - limit),
    recoveryBlocked,
    expandedOnlyUses,
    inspectionBlockedUses,
  })
  return { assets, record, accounting }
}
