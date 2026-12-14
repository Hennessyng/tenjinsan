import { execFile } from "node:child_process"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeEach, expect, it } from "vitest"
import { draw } from "./ten35-review/draw.ts"
import { inspect } from "./ten35-review/geometry.ts"
import { prepare, verify } from "./ten35-review/kit.ts"
import { decode, encode, paint } from "./ten35-review/raster.ts"
import { seal } from "./ten35-review/seal.ts"

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ten35-dummy-"))
})
afterEach(async () => {
  await rm(root, { force: true, recursive: true })
})

async function dummy() {
  const commitment = prepare(root)
  expect(commitment).toMatch(/^[0-9a-f]{64}$/u)
  expect(await readdir(join(root, "share"))).toEqual(["diagram.png"])
  const png = await readFile(join(root, "share/diagram.png"))
  const answer = inspect(png)
  if (!answer) throw new TypeError("Missing dummy geometry")
  await writeFile(join(root, "diagram.png"), png)
  return { commitment, answer }
}

it.each([0, 1, 2, 3])("reads the pixels without a key, layout %i", (corner) => {
  const { png, key } = draw(corner)
  expect(JSON.stringify(inspect(png)) === JSON.stringify(key)).toBe(true)
  expect(inspect(Buffer.concat([png, Buffer.from("extra")]))).toBeNull()
})

it.each(["reversed", "missing", "double", "ambiguous", "inverted-tip"] as const)(
  "refuses %s arrow pixels on either axis before comparison",
  (fault) => {
    const { png } = draw(3)
    expect(inspect(png)).not.toBeNull()
    for (const horizontal of [true, false]) {
      const bits = decode(png)
      if (!bits) throw new TypeError("Invalid dummy raster")
      const length = horizontal ? 128 : 42
      for (let i = 0; i <= length; i++) {
        for (let j = -13; j <= 13; j++) {
          const shaft = Math.abs(j) <= 1
          const near = i <= 13 && Math.abs(j) <= i
          const far = i >= length - 13 && Math.abs(j) <= length - i
          const inverted = Math.abs(j) <= i - length + 13
          const ink = {
            reversed: shaft || near,
            missing: false,
            double: shaft || near || far,
            ambiguous: shaft || (far && j > 0),
            "inverted-tip": shaft || inverted,
          }
          paint(bits, horizontal ? 64 + i : 216 + j, horizontal ? 125 + j : 59 + i, ink[fault])
        }
      }
      const mutated = encode(bits)
      expect(mutated.equals(png)).toBe(false)
      expect(inspect(mutated) === null).toBe(true)
    }
  },
)

it("freezes before handing over only the PNG and compares one sealed dummy response", async () => {
  const { commitment, answer } = await dummy()
  expect(() => prepare(root)).toThrow()
  await writeFile(join(root, "reading.json"), JSON.stringify({ ...answer, uncertain: false }))
  const response = seal(root)
  expect(() => seal(root)).toThrow()
  expect(verify(root, commitment, response)).toBe("agreement-only")
  expect(() => verify(root, commitment, response)).toThrow()
})

it("runs the four-file reader on Node 24 alone and refuses a changed packet", async () => {
  const reader = await mkdtemp(join(tmpdir(), "ten35-reader-"))
  const tools = await mkdtemp(join(tmpdir(), "ten35-tools-"))
  const kit = resolve("tests/diagnostics/ten35-review")
  const run = (cwd: string, role: "creator" | "reader", args: string[]) => {
    const script = join(role === "reader" ? tools : kit, `${role}.ts`)
    return promisify(execFile)(process.execPath, [script, ...args], {
      cwd,
      env: { TMPDIR: tmpdir() },
    })
  }
  try {
    const files = ["READER.md", "files.ts", "reader.ts", "seal.ts"]
    for (const name of files) await writeFile(join(tools, name), await readFile(join(kit, name)))
    expect((await readdir(tools)).sort()).toEqual(files)
    const check = await run(reader, "reader", ["--preflight"])
    expect(check.stdout.trim()).toBe("Reader ready. No attempt used.")
    expect(await readdir(reader)).toEqual([])
    expect((await readdir(tools)).sort()).toEqual(files)
    const frozen = await run(root, "creator", ["prepare"])
    expect(frozen.stdout.trim()).toMatch(/^[a-f0-9]{64}$/u)
    await writeFile(join(reader, "diagram.png"), await readFile(join(root, "share/diagram.png")))
    const blank = { labels: [], arrows: [], isolated: [], uncertain: true }
    await writeFile(join(reader, "reading.json"), JSON.stringify(blank))
    const sealed = await run(reader, "reader", [])
    expect(sealed.stdout.trim()).toMatch(/^[a-f0-9]{64}$/u)
    await expect(run(reader, "reader", [])).rejects.toMatchObject({ code: 1 })
    const packet = await readFile(join(reader, "response.json"))
    await writeFile(join(root, "response.json"), Buffer.concat([packet, Buffer.from(" ")]))
    const args = ["verify", frozen.stdout.trim(), sealed.stdout.trim()]
    const result = await run(root, "creator", args)
    expect(result.stdout.trim()).toBe("invalid")
    await writeFile(join(root, "response.json"), packet)
    await expect(run(root, "creator", args)).rejects.toMatchObject({ code: 1 })
  } finally {
    await rm(reader, { force: true, recursive: true })
    await rm(tools, { force: true, recursive: true })
  }
})

it.each([
  '{"labels":[],"labels":[],"arrows":[],"isolated":[],"uncertain":true}',
  '{"arrows":[],"labels":[],"isolated":[],"uncertain":true}',
  '{"labels":["a"],"arrows":[],"isolated":[],"uncertain":false}',
  '{"labels":[],"arrows":[["A"]],"isolated":[],"uncertain":false}',
  '{"labels":[],"arrows":[],"isolated":[],"uncertain":"false"}',
  '{"labels":[],"arrows":[],"isolated":[]}',
  '{"labels":["A","A"],"arrows":[],"isolated":[],"uncertain":true}',
  '{"labels":[],"arrows":[["A","B"],["A","B"]],"isolated":[],"uncertain":false}',
  '{"labels":[],"arrows":[],"isolated":["B","B"],"uncertain":true}',
])("refuses malformed or duplicate reading %# without a packet", async (raw) => {
  await writeFile(join(root, "diagram.png"), Buffer.alloc(80))
  await writeFile(join(root, "reading.json"), raw)
  expect(() => seal(root)).toThrow()
  expect(await readdir(root)).not.toContain("response.json")
  expect(() => seal(root)).toThrow()
})

it("never forwards extra reader fields and consumes the submission on invalid input", async () => {
  const { answer } = await dummy()
  const record = { ...answer, uncertain: false, extra: "dummy-canary" }
  await writeFile(join(root, "reading.json"), JSON.stringify(record))
  expect(() => seal(root)).toThrow()
  expect(await readdir(root)).not.toContain("response.json")
  expect(() => seal(root)).toThrow()
})

it.each(["uncertain", "flipped", "omitted", "wrong-key", "wrong-response", "altered-image"])(
  "closes permanently after %s without disclosing a correction",
  async (fault) => {
    const { commitment, answer } = await dummy()
    if (fault === "flipped") answer.arrows[0]?.reverse()
    if (fault === "omitted") answer.isolated.length = 0
    const record = { ...answer, uncertain: fault === "uncertain" }
    await writeFile(join(root, "reading.json"), JSON.stringify(record))
    if (fault === "altered-image") await writeFile(join(root, "diagram.png"), Buffer.alloc(80))
    const response = seal(root)
    const status = verify(
      root,
      fault === "wrong-key" ? "0".repeat(64) : commitment,
      fault === "wrong-response" ? "0".repeat(64) : response,
    )
    expect(status).toBe(
      fault === "uncertain"
        ? "uncertain"
        : ["flipped", "omitted"].includes(fault)
          ? "mismatch"
          : "invalid",
    )
    expect(() => verify(root, commitment, response)).toThrow()
  },
)
