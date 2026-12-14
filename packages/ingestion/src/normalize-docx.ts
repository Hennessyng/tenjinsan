import type { FileHandle } from "node:fs/promises"
import { ResourcePath } from "@reading-studio/contracts"
import type { DocumentBlock, ExtractedDocument } from "./document-model.ts"
import { DOCUMENT_LIMITS } from "./document-policy.ts"
import { epubAssets } from "./epub-assets.ts"
import { children, NormalizationError, reference, type XmlNode, xml } from "./normalize-xml.ts"
import { inspectZip } from "./zip-inspection.ts"

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const REL = "http://schemas.openxmlformats.org/package/2006/relationships"
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main"
const LINK = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
const ancillary = /^word\/(header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/u
const metadata = /^word\/(styles|numbering|settings|fontTable|webSettings|theme\/[^/]+)\.xml$/u

function originalProse(root: XmlNode) {
  const pieces: string[] = []
  const collect = (node: XmlNode) => {
    if (
      node.uri !== WORD ||
      ["object", "drawing", "pict", "txbxContent", "del"].includes(node.name)
    )
      return
    if (["p", "tab", "br", "cr"].includes(node.name)) pieces.push(" ")
    for (const child of node.children) {
      if (typeof child !== "string") collect(child)
      else if (node.name === "t") pieces.push(child)
    }
  }
  collect(root)
  return pieces.join("").replace(/\s+/gu, " ").trim()
}

function partText(root: XmlNode, part: string, image: (id?: string) => void) {
  const drawing = (node: XmlNode) => {
    if (node.uri === DRAWING && node.name === "blip") {
      image(node.attributes.get(`${LINK}|embed`))
      return
    }
    for (const child of node.children) if (typeof child !== "string") drawing(child)
  }
  const blocks: DocumentBlock[] = []
  const omitted = new Set<string>()
  let paragraph = 0
  const visit = (node: XmlNode, table = false) => {
    if (node.uri !== WORD) {
      omitted.add("foreign-content")
      return
    }
    if (
      ["object", "drawing", "pict", "altChunk", "txbxContent", "del", "instrText"].includes(
        node.name,
      )
    ) {
      omitted.add(node.name)
      if (node.name === "drawing") drawing(node)
      return
    }
    if (node.name === "p") {
      paragraph++
      let text = ""
      const collect = (child: XmlNode) => {
        if (child.uri !== WORD) {
          omitted.add("foreign-content")
          return
        }
        if (["object", "drawing", "pict", "txbxContent", "del", "instrText"].includes(child.name)) {
          omitted.add(child.name)
          if (child.name === "drawing") drawing(child)
          return
        }
        if (child.name === "t")
          text += child.children.filter((item) => typeof item === "string").join("")
        else if (child.name === "tab") text += "\t"
        else if (child.name === "br" || child.name === "cr") text += "\n"
        else for (const item of child.children) if (typeof item !== "string") collect(item)
      }
      collect(node)
      if (!text.trim()) return
      const properties = children(node, "pPr")[0]
      const style = properties && children(properties, "pStyle")[0]?.attributes.get(`${WORD}|val`)
      const heading = style && /^Heading[1-6]$/iu.test(style) ? Number(style.slice(-1)) : undefined
      blocks.push({
        text,
        structure: table
          ? "table-cell"
          : properties && children(properties, "numPr").length
            ? "list-item"
            : "paragraph",
        ...(heading ? { heading } : {}),
        locator: { kind: "docx", part: ResourcePath.parse(part), paragraph },
      })
      return
    }
    for (const child of node.children)
      if (typeof child !== "string") visit(child, table || node.name === "tc")
  }
  visit(root)
  return { blocks, omitted }
}

export async function normalizeDocx(file: FileHandle): Promise<ExtractedDocument> {
  const files = new Map<string, Uint8Array>()
  await inspectZip(file, {
    bytes: (await file.stat()).size,
    limits: DOCUMENT_LIMITS.docx,
    capture: files,
    format: "docx",
  })
  const documents = new Map<string, XmlNode>()
  for (const [path, bytes] of files)
    if (path.endsWith(".xml") || path.endsWith(".rels")) documents.set(path, xml(bytes))
  const types = documents.get("[Content_Types].xml")
  if (
    types?.name !== "Types" ||
    types.uri !== "http://schemas.openxmlformats.org/package/2006/content-types"
  )
    throw new NormalizationError("invalid-package")
  let main: string | undefined
  const targets = new Map<string, string>()
  for (const [path, root] of documents) {
    if (root.uri === WORD && children(root, "documentProtection").length)
      throw new NormalizationError("protected-document")
    if (!path.endsWith(".rels")) continue
    if (root.name !== "Relationships" || root.uri !== REL)
      throw new NormalizationError("invalid-package")
    for (const rel of children(root, "Relationship")) {
      const target = rel.attributes.get("Target")
      if (!target || rel.attributes.get("TargetMode") === "External")
        throw new NormalizationError("unsafe-reference")
      const base =
        path === "_rels/.rels" ? "root" : path.replace("/_rels/", "/").replace(/\.rels$/u, "")
      const resolved = reference(base, target).path
      const id = rel.attributes.get("Id")
      if (id) {
        const key = JSON.stringify([base, id])
        const valid = rel.attributes.get("Type") === `${LINK}/image` && !targets.has(key)
        targets.set(key, valid ? target : "")
      }
      if (path === "_rels/.rels" && rel.attributes.get("Type") === OFFICE) main = resolved
    }
  }
  const body = main && documents.get(main)
  if (!main || !body || body.name !== "document" || body.uri !== WORD)
    throw new NormalizationError("invalid-package")
  const chapters: ExtractedDocument["chapters"][number][] = []
  const originals: ExtractedDocument["originals"][number][] = []
  const skipped: ExtractedDocument["skipped"][number][] = []
  const defaults = children(types, "Default").filter(
    (item) => item.attributes.get("Extension")?.toLowerCase() === "png",
  )
  const png = defaults.length === 1 && defaults[0]?.attributes.get("ContentType") === "image/png"
  const overrides = new Set(children(types, "Override").map((o) => o.attributes.get("PartName")))
  const manifest = [...files.keys()]
    .filter((path) => png && /^word\/media\/[^/]+\.png$/iu.test(path) && !overrides.has(`/${path}`))
    .map((path) => ({ path, media: "image/png" }))
  const { assets, record, accounting } = epubAssets(files, manifest)
  for (const path of [main, ...[...files.keys()].filter((path) => path !== main).sort()]) {
    const root = documents.get(path)
    if (root && (path === main || ancillary.test(path))) {
      originals.push({
        path,
        role: path === main ? "main-chapter" : "supplementary",
        text: originalProse(root),
      })
      const count = assets.length
      const content = partText(root, path, (id) =>
        record(path, targets.get(JSON.stringify([path, id]))),
      )
      if (assets.length > count) skipped.push({ path, reason: "removed:img" })
      chapters.push({
        path,
        role: path === main ? "main-chapter" : "supplementary",
        blocks: content.blocks,
      })
      if (content.blocks.length === 0)
        skipped.push({
          path,
          role: path === main ? "main-chapter" : "supplementary",
          reason: "empty-text",
        })
      for (const reason of content.omitted) skipped.push({ path, reason: `removed:${reason}` })
    } else if (path !== "[Content_Types].xml" && !path.endsWith(".rels") && !metadata.test(path)) {
      skipped.push({ path, role: "supplementary", reason: "unsupported-part" })
    }
  }
  return {
    assets,
    imageCounts: accounting(),
    originals,
    chapters,
    skipped,
    pages: [],
    coverage: skipped.length ? "partial" : "complete",
  }
}
