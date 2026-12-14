import { randomUUID } from "node:crypto"
import { encode, glyphs, paint } from "./raster.ts"

export function draw(corner: number) {
  const labels = Object.keys(glyphs)
    .map((label) => ({ label, rank: randomUUID() }))
    .sort((a, b) => a.rank.localeCompare(b.rank))
    .slice(0, 4)
    .map(({ label }) => label)
  const pixels = Buffer.alloc(5280, 255)
  for (let row = 0; row < 160; row++) pixels[row * 33] = 0
  const positions = labels.map((label, i) => {
    const x = i % 2 ? 216 : 40
    const y = i >= 2 ? 125 : 35
    for (let k = -20; k <= 20; k++) {
      for (const side of [-20, 20]) {
        paint(pixels, x + k, y + side)
        paint(pixels, x + side, y + k)
      }
    }
    const shape = Object.entries(glyphs).find(([name]) => name === label)?.[1]
    if (!shape) throw new TypeError("Invalid glyph")
    shape.forEach((bits, line) => {
      for (let dx = 0; dx < 20; dx++) {
        if (bits & (16 >> (dx >> 2))) {
          for (let dy = 0; dy < 4; dy++) paint(pixels, x - 10 + dx, y - 14 + 4 * line + dy)
        }
      }
    })
    return { x, y, label }
  })
  const tip = positions[corner]
  if (!tip) throw new TypeError("Invalid corner")
  const arrows = []
  const isolated = []
  for (const tail of positions) {
    if (tail === tip) continue
    const dx = Math.sign(tip.x - tail.x)
    const dy = Math.sign(tip.y - tail.y)
    if (dx && dy) {
      isolated.push(tail.label)
      continue
    }
    arrows.push([tail.label, tip.label])
    const length = Math.abs(tip.x - tail.x) + Math.abs(tip.y - tail.y)
    for (let along = 24; along <= length - 24; along++) {
      const distance = length - 24 - along
      const width = distance <= 13 ? Math.max(1, distance) : 1
      for (let cross = -width; cross <= width; cross++) {
        paint(pixels, tail.x + dx * along + dy * cross, tail.y + dy * along + dx * cross)
      }
    }
  }
  return { png: encode(pixels), key: { labels: labels.sort(), arrows: arrows.sort(), isolated } }
}
