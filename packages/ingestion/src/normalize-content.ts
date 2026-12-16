import { children, EPUB, NormalizationError, XHTML, type XmlNode } from "./normalize-xml.ts"

export type TextBlock = {
  readonly text: string
  readonly fragment?: string
  readonly heading?: number
  readonly pageLabel?: string
}
const blocked = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "template",
  "link",
  "meta",
  "img",
  "audio",
  "video",
  "source",
])
const boundaries = new Set([
  "p",
  "div",
  "section",
  "article",
  "li",
  "blockquote",
  "pre",
  "tr",
  "dt",
  "dd",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
])

export function originalProse(root: XmlNode) {
  const pieces: string[] = []
  const collect = (node: XmlNode) => {
    if (node.uri !== XHTML || blocked.has(node.name)) return
    if (node.attributes.get("role") === "doc-pagebreak") return
    if (node.attributes.get(`${EPUB}|type`)?.split(/\s+/u).includes("pagebreak")) return
    const boundary = boundaries.has(node.name) || node.attributes.has("id")
    if (boundary || node.name === "br") pieces.push(" ")
    for (const item of node.children) {
      if (typeof item === "string") pieces.push(item)
      else collect(item)
    }
    if (boundary) pieces.push(" ")
  }
  for (const body of children(root, "body")) collect(body)
  return pieces.join("").replace(/\s+/gu, " ").trim()
}

export function chapterContent(
  root: XmlNode,
  image: (src: string | undefined, node: XmlNode) => void,
  trace?: {
    enter(node: XmlNode, offset: number): void
    leave(node: XmlNode, offset: number): void
    flush(raw: string, block: TextBlock | undefined): void
  },
) {
  if (root.name !== "html" || root.uri !== XHTML) throw new NormalizationError("invalid-xml")
  const body = children(root, "body")[0]
  if (!body) throw new NormalizationError("invalid-xml")
  const blocks: TextBlock[] = []
  const omitted: string[] = []
  let text = ""
  let pageLabel: string | undefined
  let context: { readonly fragment?: string; readonly heading?: number } = {}
  const flush = () => {
    const normalized = text.replace(/\s+/gu, " ").trim()
    if (normalized)
      blocks.push({
        text: normalized,
        ...context,
        ...(pageLabel === undefined ? {} : { pageLabel }),
      })
    trace?.flush(text, normalized ? blocks.at(-1) : undefined)
    text = ""
  }
  const visit = (node: XmlNode) => {
    if (node.uri !== XHTML || blocked.has(node.name)) {
      if (node.name === "img" && node.uri === XHTML) image(node.attributes.get("src"), node)
      omitted.push(node.name)
      return
    }
    const previous = context
    const fragment =
      node.attributes.get("id") ?? node.attributes.get("http://www.w3.org/XML/1998/namespace|id")
    const boundary = boundaries.has(node.name) || fragment !== undefined
    if (boundary) flush()
    trace?.enter(node, text.length)
    const blockStart = blocks.length
    const heading = /^h[1-6]$/u.test(node.name) ? Number(node.name.slice(1)) : context.heading
    context = {
      ...context,
      ...(fragment === undefined ? {} : { fragment }),
      ...(heading === undefined ? {} : { heading }),
    }
    if (
      node.attributes.get(`${EPUB}|type`)?.split(/\s+/u).includes("pagebreak") ||
      node.attributes.get("role") === "doc-pagebreak"
    ) {
      flush()
      pageLabel =
        node.attributes.get("title") ??
        node.attributes.get("aria-label") ??
        node.children
          .filter((child) => typeof child === "string")
          .join("")
          .trim()
      blocks.push({ text: "", ...context, pageLabel })
    } else {
      if (node.name === "br") text += " "
      for (const child of node.children) {
        if (typeof child === "string") text += child
        else visit(child)
      }
    }
    trace?.leave(node, text.length)
    if (boundary) flush()
    if (
      fragment !== undefined &&
      !blocks.slice(blockStart).some((block) => block.fragment === fragment)
    ) {
      blocks.splice(blockStart, 0, {
        text: "",
        fragment,
        ...(pageLabel === undefined ? {} : { pageLabel }),
      })
    }
    context = previous
  }
  visit(body)
  flush()
  return { blocks, omitted }
}
