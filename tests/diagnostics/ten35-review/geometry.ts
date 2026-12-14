import { decode, glyphs, paint } from "./raster.ts"

// Recognize the four fixed box sites and consume all ink, without a layout or key input.
export function inspect(image: Buffer) {
  const bits = decode(image)
  if (!bits) return null
  const black = (x: number, y: number) =>
    (bits.readUInt8(y * 33 + 1 + (x >> 3)) & (128 >> (x % 8))) === 0
  const nodes = []
  for (const y of [35, 125]) {
    for (const x of [40, 216]) {
      const rows: number[] = []
      for (let j = -20; j <= 20; j++) {
        let value = 0
        for (let i = -20; i <= 20; i++) {
          const ink = black(x + i, y + j)
          if (Math.max(Math.abs(i), Math.abs(j)) === 20) {
            if (!ink) return null
          } else if (i >= -10 && i < 10 && j >= -14 && j < 14) {
            const left = x + i - ((i + 10) % 4)
            const top = y + j - ((j + 14) % 4)
            if (ink !== black(left, top)) return null
            if (x + i === left) value = value * 2 + Number(ink)
          } else if (ink) return null
        }
        if (j >= -14 && j < 14 && (j + 14) % 4 === 0) rows.push(value)
      }
      const label = Object.entries(glyphs).find(([, glyph]) => glyph.join() === rows.join())?.[0]
      if (!label) return null
      nodes.push({ x, y, label })
      for (let j = -20; j <= 20; j++) {
        for (let i = -20; i <= 20; i++) paint(bits, x + i, y + j, false)
      }
    }
  }
  const labels = nodes.map((node) => node.label).sort()
  if (new Set(labels).size !== 4) return null
  const arrows: string[][] = []
  for (const a of nodes) {
    for (const b of nodes) {
      const horizontal = a.y === b.y && a.x < b.x
      if (!horizontal && !(a.x === b.x && a.y < b.y)) continue
      const last = horizontal ? 128 : 42
      const widths = []
      for (let i = 0; i <= last; i++) {
        let radius = -1
        let count = 0
        for (let j = -13; j <= 13; j++) {
          const x = a.x + (horizontal ? 24 + i : j)
          const y = a.y + (horizontal ? j : 24 + i)
          if (!black(x, y)) continue
          count++
          if (radius === -1) radius = -j
          if (j > radius || radius < 0) return null
          paint(bits, x, y, false)
        }
        if (count && count !== 2 * radius + 1) return null
        widths.push(radius)
      }
      if (widths.every((r) => r === -1)) continue
      const forward = widths[last - 13] === 13
      for (const [i, radius] of widths.entries()) {
        const depth = forward ? last - i : i
        if (radius !== (depth <= 13 ? Math.max(1, depth) : 1)) return null
      }
      arrows.push(forward ? [a.label, b.label] : [b.label, a.label])
    }
  }
  if (bits.some((byte, i) => byte !== (i % 33 ? 255 : 0))) return null
  if (arrows.length !== 2 || arrows[0]?.[1] !== arrows[1]?.[1]) return null
  const isolated = labels.filter((name) => !arrows.flat().includes(name))
  return isolated.length === 1 ? { labels, arrows: arrows.sort(), isolated } : null
}
