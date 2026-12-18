import type { FileHandle } from "node:fs/promises"
import { ArchiveError, DEFAULT_ARCHIVE_LIMITS } from "./archive-policy.ts"
import { epubAssets } from "./epub-assets.ts"
import { chapterContent, originalProse, type TextBlock } from "./normalize-content.ts"
import { navigation } from "./normalize-navigation.ts"
import { children, NormalizationError, reference, xml } from "./normalize-xml.ts"
import { previewImage } from "./preview-epub-image.ts"
import { inspectZip } from "./zip-inspection.ts"

type Role = "main-chapter" | "supplementary"
type Chapter = { readonly path: string; readonly role: Role; readonly blocks: readonly TextBlock[] }
type Skipped = { readonly path: string; readonly role?: Role; readonly reason: string }

export const previewEpubImage = previewImage(readEpub)

export function normalizeEpub(file: FileHandle) {
  return readEpub(file, new Map())
}

async function readEpub(file: FileHandle, files: Map<string, Uint8Array>) {
  const bytes = (await file.stat()).size
  if (bytes > DEFAULT_ARCHIVE_LIMITS.compressedBytes) throw new ArchiveError("limit-exceeded")
  await inspectZip(file, { bytes, limits: DEFAULT_ARCHIVE_LIMITS, capture: files })
  const document = (path: string, context: "metadata" | "xhtml" = "metadata") => {
    const data = files.get(path)
    if (!data) throw new NormalizationError("invalid-package")
    return xml(data, context)
  }
  const container = document("META-INF/container.xml")
  if (
    container.name !== "container" ||
    container.uri !== "urn:oasis:names:tc:opendocument:xmlns:container"
  )
    throw new NormalizationError("invalid-package")
  const roots = children(container, "rootfiles")[0]
  const packagePath =
    roots &&
    children(roots, "rootfile")
      .find((item) => item.attributes.get("media-type") === "application/oebps-package+xml")
      ?.attributes.get("full-path")
  if (!packagePath) throw new NormalizationError("invalid-package")
  const path = reference("root", packagePath).path
  const opf = document(path)
  if (opf.name !== "package" || opf.uri !== "http://www.idpf.org/2007/opf")
    throw new NormalizationError("invalid-package")
  const manifest = children(opf, "manifest")[0]
  const spine = children(opf, "spine")[0]
  if (!manifest || !spine) throw new NormalizationError("invalid-package")
  const items = new Map<
    string,
    { readonly path: string; readonly media: string; readonly nav: boolean }
  >()
  for (const item of children(manifest, "item")) {
    const id = item.attributes.get("id")
    const href = item.attributes.get("href")
    const media = item.attributes.get("media-type")
    if (!id || !href || !media || items.has(id)) throw new NormalizationError("invalid-package")
    items.set(id, {
      path: reference(path, href).path,
      media,
      nav: item.attributes.get("properties")?.split(/\s+/u).includes("nav") ?? false,
    })
  }
  const skipped: Skipped[] = []
  const { assets, record, accounting } = epubAssets(files, items.values())
  const chapters: Chapter[] = []
  const used = new Set<string>()
  let coverage: "complete" | "partial" = "complete"
  const refs = children(spine, "itemref")
  if (refs.length === 0) throw new NormalizationError("invalid-package")
  const spineItems = refs.map((ref) => {
    const item = items.get(ref.attributes.get("idref") ?? "")
    if (!item || used.has(item.path)) throw new NormalizationError("invalid-package")
    used.add(item.path)
    const linear = ref.attributes.get("linear")
    if (linear !== undefined && linear !== "yes" && linear !== "no")
      throw new NormalizationError("invalid-package")
    const role: Role = linear === "no" || item.nav ? "supplementary" : "main-chapter"
    return { item, role }
  })
  const inventory = spineItems
    .filter(({ item }) => files.has(item.path) && item.media === "application/xhtml+xml")
    .map(({ item, role }) => ({ path: item.path, role }))
  const eligible = new Set(inventory.map((entry) => entry.path))
  const originals: { readonly path: string; readonly role: Role; readonly text: string }[] = []
  for (const { item, role } of spineItems) {
    if (!eligible.has(item.path)) {
      coverage = "partial"
      skipped.push({
        path: item.path,
        role,
        reason: files.has(item.path) ? "non-text" : "missing-resource",
      })
      continue
    }
    const root = document(item.path, "xhtml")
    originals.push({ path: item.path, role, text: originalProse(root) })
    const content = chapterContent(root, (src) => record(item.path, src))
    chapters.push({ path: item.path, role, blocks: content.blocks })
    for (const name of new Set(content.omitted))
      skipped.push({ path: item.path, role, reason: `removed:${name}` })
    if (!content.blocks.some((block) => block.text)) {
      coverage = "partial"
      skipped.push({ path: item.path, role, reason: "empty-text" })
    }
  }
  const nav =
    [...items.values()].find((item) => item.nav) ?? items.get(spine.attributes.get("toc") ?? "")
  const links = nav
    ? navigation(
        document(nav.path, nav.media === "application/xhtml+xml" ? "xhtml" : "metadata"),
        nav.path,
      )
    : { navigation: [], pages: [] }
  for (const item of items.values()) {
    if (!used.has(item.path) && item !== nav) {
      skipped.push({
        path: item.path,
        ...(item.media === "application/xhtml+xml" ? { role: "supplementary" as const } : {}),
        reason: item.media === "application/xhtml+xml" ? "outside-spine" : "non-text",
      })
      if (item.media === "application/xhtml+xml") coverage = "partial"
    }
  }
  return {
    chapters,
    ...links,
    skipped,
    coverage,
    inventory,
    spineOrder: spineItems.map(({ item }) => item.path),
    originals,
    assets,
    imageCounts: accounting(),
  }
}
