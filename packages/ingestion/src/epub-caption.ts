import { chapterContent, type TextBlock } from "./normalize-content.ts"
import { XHTML, type XmlNode, xml } from "./normalize-xml.ts"

function explicitCaption(figure: XmlNode) {
  const elements = figure.children.filter((child) => typeof child !== "string")
  const caption = elements.find((child) => child.name === "figcaption")
  let image = elements.find((child) => child !== caption)
  if (!caption || !image || elements.length !== 2 || caption.uri !== XHTML || image.uri !== XHTML)
    return null
  if (figure.children.some((child) => typeof child === "string" && child.trim())) return null
  const visible = (node: XmlNode) =>
    !node.attributes.has("hidden") &&
    !node.attributes.has("style") &&
    node.attributes.get("aria-hidden") !== "true"
  const inline = (node: XmlNode): boolean =>
    visible(node) &&
    node.children.every(
      (child) =>
        typeof child === "string" ||
        (child.uri === XHTML &&
          ["span", "em", "strong", "i", "b", "sub", "sup", "br"].includes(child.name) &&
          inline(child)),
    )
  while (["div", "p", "span"].includes(image.name)) {
    if (!visible(image) || image.children.some((c) => typeof c === "string" && c.trim()))
      return null
    const nested: XmlNode[] = image.children.filter((c) => typeof c !== "string")
    if (nested.length !== 1 || nested[0]?.uri !== XHTML) return null
    image = nested[0]
  }
  const paragraphs = caption.children.filter((c) => typeof c !== "string")
  const split = paragraphs.length > 0 && paragraphs.every((p) => p.uri === XHTML && p.name === "p")
  const parts = split ? paragraphs : [caption]
  if (
    image.name !== "img" ||
    !visible(caption) ||
    parts.length > 8 ||
    (split && caption.children.some((c) => typeof c === "string" && c.trim())) ||
    !visible(figure) ||
    !visible(image) ||
    !parts.every(inline) ||
    image.children.length ||
    image.attributes.has("srcset")
  )
    return null
  return { image, parts }
}

// Follow the same text buffer as normalization. A split caption has no single safe locator.
export function epubCaption(bytes: Uint8Array, ordinal: number) {
  const root = xml(bytes, "xhtml")
  const normalized = (text: string) => text.replace(/\s+/gu, " ").trim()
  let wanted: XmlNode | undefined
  let images = 0
  chapterContent(root, (_, node) => {
    if (++images === ordinal) wanted = node
  })
  if (!wanted) return null
  const parts: XmlNode[] = []
  let depth = 0
  let active: { node: XmlNode; start: number } | undefined
  const pending: { node: XmlNode; start: number; end: number }[] = []
  const locations = new Map<
    XmlNode,
    { block: TextBlock; start: number; end: number; text: string }
  >()
  const { blocks } = chapterContent(root, () => undefined, {
    enter(node, offset) {
      if (node.name === "figure" && ++depth === 1) {
        const pair = explicitCaption(node)
        if (pair && pair.image === wanted) parts.push(...pair.parts)
      }
      if (parts.includes(node)) active = { node, start: offset }
    },
    leave(node, offset) {
      if (node.name === "figure") depth--
      if (active?.node === node) {
        pending.push({ ...active, end: offset })
        active = undefined
      }
    },
    flush(raw, block) {
      active = undefined
      for (const item of pending.splice(0)) {
        if (!block) continue
        const text = normalized(raw.slice(item.start, item.end))
        if (!text || text.length > 512) continue
        const end = normalized(raw.slice(0, item.end)).length
        const start = end - text.length
        if (start >= 0 && block.text.slice(start, end) === text)
          locations.set(item.node, { block, start, end, text })
      }
    },
  })
  if (!parts.length || blocks.some((b) => b.text.length > 100000)) return null
  const spans = []
  for (const part of parts) {
    const match = locations.get(part)
    if (!match) return null
    spans.push({
      position: blocks.indexOf(match.block),
      start: match.start,
      end: match.end,
      text: match.text,
    })
  }
  return spans
}
