import { freeze, hash, load } from "./files.ts"

function label(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]$/u.test(value)
}

function arrow(value: unknown): value is [string, string] {
  return Array.isArray(value) && value.length === 2 && value.every(label)
}

function list<T>(value: unknown, limit: number, valid: (item: unknown) => item is T): value is T[] {
  if (!Array.isArray(value) || value.length > limit || !value.every(valid)) return false
  return new Set(value.map((item) => JSON.stringify(item))).size === value.length
}

export function parseReading(raw: string) {
  const value: unknown = JSON.parse(raw)
  if (
    !value ||
    typeof value !== "object" ||
    !("labels" in value) ||
    !("arrows" in value) ||
    !("isolated" in value) ||
    !("uncertain" in value)
  )
    return null
  const { labels, arrows, isolated, uncertain } = value
  if (
    !list(labels, 26, label) ||
    !list(arrows, 32, arrow) ||
    !list(isolated, 26, label) ||
    typeof uncertain !== "boolean"
  )
    return null
  const answer = { labels, arrows, isolated, uncertain }
  return raw.replace(/[ \t\r\n]/gu, "") === JSON.stringify(answer) ? answer : null
}

export function seal(root: string) {
  freeze(root, "submitted", "closed")
  const image = hash(load(root, "diagram.png"))
  const raw = load(root, "reading.json").toString("utf8")
  if (!parseReading(raw)) throw new TypeError("Noncanonical submission")
  const packet = Buffer.from(JSON.stringify({ image, reading: raw }))
  if (packet.length > 8192) throw new TypeError("Oversized response")
  freeze(root, "response.json", packet)
  return hash(packet)
}
