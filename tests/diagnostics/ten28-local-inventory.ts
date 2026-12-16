import type { FileHandle } from "node:fs/promises"
import type { NormalizationRevision } from "@reading-studio/contracts"
import { DEFAULT_ARCHIVE_LIMITS } from "../../packages/ingestion/src/archive-policy.ts"
import { imagePath } from "../../packages/ingestion/src/epub-assets.ts"
import {
  children,
  EPUB,
  reference,
  XHTML,
  type XmlNode,
  xml,
} from "../../packages/ingestion/src/normalize-xml.ts"
import { inspectZip } from "../../packages/ingestion/src/zip-inspection.ts"

const compact = (text: string) => text.replace(/\s/gu, "")
const excluded = new Set(
  "script style iframe object embed template link meta img audio video source".split(" "),
)

function bodyInventory(root: XmlNode, image: (src: string | undefined) => void) {
  const body = children(root, "body")[0]
  if (!body) throw new TypeError("Invalid chapter")
  const omitted = new Set<string>()
  const headings: string[] = []
  let paragraphs = 0
  let sections = 0
  const parts: string[] = []
  const passages: string[] = []
  let startOfPassage = 0
  function split() {
    const text = parts.slice(startOfPassage).join("")
    if (text.trim()) passages.push(text)
    startOfPassage = parts.length
  }
  function walk(node: XmlNode) {
    if (node.uri !== XHTML || excluded.has(node.name)) {
      const src = node.attributes.get("src")
      if (node.uri === XHTML && node.name === "img") image(src)
      omitted.add(`removed:${node.name}`)
      return
    }
    if (
      node.attributes.get(`${EPUB}|type`)?.split(/\s+/u).includes("pagebreak") ||
      node.attributes.get("role") === "doc-pagebreak"
    )
      return
    if (node.name === "p") paragraphs++
    if (node.name === "section") sections++
    const heading = /^h[1-6]$/u.test(node.name)
    if (heading || node.name === "section") split()
    const start = parts.length
    for (const child of node.children) {
      if (typeof child === "string") parts.push(child)
      else walk(child)
    }
    if (node.name === "section") split()
    if (heading) {
      const title = compact(parts.slice(start).join(""))
      if (title) headings.push(title)
    }
  }
  walk(body)
  split()
  const text = compact(parts.join(""))
  if (!text) omitted.add("empty-text")
  return { omitted, headings, paragraphs, sections, text, passages }
}

export async function inspectOriginal(file: FileHandle) {
  const bytes = (await file.stat()).size
  const limits = DEFAULT_ARCHIVE_LIMITS
  if (bytes > limits.compressedBytes) throw new RangeError("Archive limit")
  const capture = new Map<string, Uint8Array>()
  await inspectZip(file, { bytes, limits, capture })
  const document = (path: string, mode: "metadata" | "xhtml") => {
    const entry = capture.get(path)
    if (!entry) throw new TypeError("Missing entry")
    return xml(entry, mode)
  }
  const container = document("META-INF/container.xml", "metadata")
  const packageName = children(container, "rootfiles")
    .flatMap((node) => children(node, "rootfile"))
    .find((node) => node.attributes.get("media-type") === "application/oebps-package+xml")
    ?.attributes.get("full-path")
  if (!packageName) throw new TypeError("Missing package")
  const base = reference("root", packageName).path
  const opf = document(base, "metadata")
  const items = children(opf, "manifest").flatMap((node) => children(node, "item"))
  const paths = new Map<string, string>()
  const manifest = new Map<string, XmlNode>()
  for (const node of items) {
    const id = node.attributes.get("id")
    const href = node.attributes.get("href")
    if (!id || !href || manifest.has(id)) throw new TypeError("Invalid manifest")
    paths.set(id, reference(base, href).path)
    manifest.set(id, node)
  }
  const refs = children(opf, "spine").flatMap((node) => children(node, "itemref"))
  const uses = new Map<string, number>()
  const occurrences: { resource: string; target: string | null }[] = []
  const used = new Set<string>()
  const spine = refs.map((ref, index) => {
    const id = ref.attributes.get("idref") ?? ""
    const path = paths.get(id)
    const item = manifest.get(id)
    if (!path || !item || used.has(path)) throw new TypeError("Invalid spine")
    used.add(path)
    const supplementary =
      ref.attributes.get("linear") === "no" ||
      Boolean(item.attributes.get("properties")?.split(/\s+/u).includes("nav"))
    const reason = !capture.has(path)
      ? "missing-resource"
      : item.attributes.get("media-type") !== "application/xhtml+xml"
        ? "non-text"
        : null
    const body = reason
      ? null
      : bodyInventory(document(path, "xhtml"), (src) => {
          const target = src ? imagePath(path, src) : null
          occurrences.push({ resource: path, target })
          if (target) uses.set(target, (uses.get(target) ?? 0) + 1)
        })
    return { ordinal: index + 1, path, supplementary, reason, body }
  })
  const outside = [...paths].flatMap(([id, path], index) => {
    const item = manifest.get(id)
    return !used.has(path) &&
      item?.attributes.get("media-type") === "application/xhtml+xml" &&
      !item.attributes.get("properties")?.split(/\s+/u).includes("nav")
      ? [{ path, ordinal: index + 1 }]
      : []
  })
  const images = {
    pngEntries: 0,
    jpegEntries: 0,
    otherImages: 0,
    imageBytes: 0,
    maxImageBytes: 0,
    uniqueReferencedAssets: 0,
    uniqueReferencedBytes: 0,
    expandedReferencedBytes: 0,
    resolvedImageUses: 0,
  }
  const counted = new Set<string>()
  for (const [id, path] of paths) {
    const media = manifest.get(id)?.attributes.get("media-type")
    const bytes = capture.get(path)?.length
    if (!media?.startsWith("image/") || counted.has(path) || bytes === undefined) continue
    counted.add(path)
    if (media === "image/png") images.pngEntries++
    else if (media === "image/jpeg") images.jpegEntries++
    else images.otherImages++
    images.imageBytes += bytes
    images.maxImageBytes = Math.max(images.maxImageBytes, bytes)
    const occurrences = uses.get(path)
    if (occurrences) {
      images.uniqueReferencedAssets++
      images.uniqueReferencedBytes += bytes
      images.expandedReferencedBytes += bytes * occurrences
      images.resolvedImageUses += occurrences
    }
  }
  return { spine, outside, images, occurrences }
}

export function inventoryReport(
  original: Awaited<ReturnType<typeof inspectOriginal>>,
  normalization: NormalizationRevision,
) {
  const { spine, outside } = original
  const resources = new Map(normalization.resources.map((r, i) => [r.path.toString(), { r, i }]))
  const omissions = normalization.omissions ?? []
  const safeReasons = new Set([
    "non-text",
    "empty-text",
    "outside-spine",
    "missing-resource",
    "removed:svg",
    ...[...excluded].map((tag) => `removed:${tag}`),
  ])
  const reasons: Record<string, number> = {}
  for (const { reason } of omissions) {
    const code = safeReasons.has(reason) ? reason : "other"
    reasons[code] = (reasons[code] ?? 0) + 1
  }
  const declares = (path: string, reason: string) =>
    omissions.some((item) => item.path === path && item.reason === reason)
  const missing: number[] = []
  const textLoss: number[] = []
  const headingLoss: number[] = []
  const undeclared: number[] = []
  const orderOrRole: number[] = []
  let last = -1
  let matches = 0
  for (const { ordinal, path, supplementary, reason, body } of spine) {
    const actual = resources.get(path)
    if (!actual) {
      missing.push(ordinal)
      continue
    }
    const { r, i } = actual
    if ((r.role === "supplementary") !== supplementary || (body && i <= last))
      orderOrRole.push(ordinal)
    if (reason && (!declares(path, reason) || r.status !== "excluded" || r.reason !== reason))
      undeclared.push(ordinal)
    if (!body) continue
    last = i
    if ([...body.omitted].some((code) => !declares(path, code))) undeclared.push(ordinal)
    const blocks = r.status === "included" ? r.blocks : []
    if (compact(blocks.map((b) => b.text).join("")) !== body.text) textLoss.push(ordinal)
    else if (body.text) matches++
    const titles = blocks.filter((b) => b.heading).map((b) => b.text)
    if (compact(titles.join("")) !== body.headings.join("")) headingLoss.push(ordinal)
  }
  const outsideLoss = outside.filter(
    ({ path }) => resources.get(path)?.r.status !== "excluded" || !declares(path, "outside-spine"),
  )
  const noText = spine.filter((r) => !r.body?.text).map((r) => r.ordinal)
  return {
    spine: spine.length,
    supplementary: spine.filter((r) => r.supplementary).length,
    reasons,
    noText,
    noTextCount: noText.length,
    skipped: spine.filter((r) => !r.body).map((r) => r.ordinal),
    outside: outside.length,
    outsideLoss: outsideLoss.map((r) => r.ordinal),
    sections: spine.reduce((n, r) => n + (r.body?.sections ?? 0), 0),
    paragraphs: spine.reduce((n, r) => n + (r.body?.paragraphs ?? 0), 0),
    headings: spine.reduce((n, r) => n + (r.body?.headings.length ?? 0), 0),
    declared: omissions.length,
    coverage: normalization.coverage,
    matches,
    textLoss,
    headingLoss,
    missing,
    undeclared,
    orderOrRole,
  }
}
