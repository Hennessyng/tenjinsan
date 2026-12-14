import { randomUUID } from "node:crypto"
import { lstatSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { draw } from "./draw.ts"
import { freeze, hash, load } from "./files.ts"
import { inspect } from "./geometry.ts"
import { parseReading } from "./seal.ts"

const digest = z.string().regex(/^[0-9a-f]{64}$/u)
const envelope = z.strictObject({ image: digest, reading: z.string() })

export function prepare(root: string) {
  const vault = join(root, "creator")
  mkdirSync(vault, { mode: 0o700 })
  const { png, key } = draw(Number.parseInt(randomUUID().slice(0, 2), 16) % 4)
  const expected = JSON.stringify(key)
  if (JSON.stringify(inspect(png)) !== expected) throw new TypeError("Invalid diagram")
  const record = Buffer.from(JSON.stringify({ nonce: randomUUID(), image: hash(png), expected }))
  freeze(vault, "frozen.json", record)
  const commitment = hash(record)
  freeze(vault, "commitment", commitment)
  const share = join(root, "share")
  mkdirSync(share, { mode: 0o700 })
  freeze(share, "diagram.png", png)
  return commitment
}

export function verify(root: string, commitment: string, response: string) {
  const vault = join(root, "creator")
  const share = join(root, "share")
  if (!lstatSync(vault).isDirectory()) throw new TypeError("Invalid custody")
  freeze(vault, "consumed", "closed")
  if (!lstatSync(share).isDirectory()) return "invalid"
  const record = load(vault, "frozen.json")
  const packet = load(root, "response.json")
  if (hash(record) !== commitment || load(vault, "commitment").toString() !== commitment)
    return "invalid"
  if (hash(packet) !== response) return "invalid"
  const frozen = z
    .strictObject({ nonce: z.string(), image: digest, expected: z.string() })
    .parse(JSON.parse(record.toString()))
  const image = load(share, "diagram.png")
  const reply = envelope.parse(JSON.parse(packet.toString()))
  if (hash(image) !== frozen.image || reply.image !== frozen.image) return "invalid"
  if (JSON.stringify(inspect(image)) !== frozen.expected) return "invalid"
  const answer = parseReading(reply.reading)
  if (!answer) return "invalid"
  const { labels, arrows, isolated, uncertain } = answer
  if (uncertain) return "uncertain"
  const canonical = JSON.stringify({
    labels: labels.sort(),
    arrows: arrows.sort(),
    isolated: isolated.sort(),
  })
  return canonical === frozen.expected ? "agreement-only" : "mismatch"
}
