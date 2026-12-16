import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { contentDigest } from "@reading-studio/contracts"
import Database from "better-sqlite3"
import { expect, it } from "vitest"
import { buildTree, executeTree } from "./ten31-tree.ts"

const source = Array.from({ length: 109 }, (_, i) => ({ block: i, start: 0, end: 4 }))
const binding = contentDigest("synthetic")
const input = {
  binding,
  source,
  windows: source.map((range) => [range]),
  omissions: ["missing", "image"],
}

it("refuses a complete child over the escaped wire limit instead of clipping it", () => {
  for (const summary of ["森".repeat(2001), '"'.repeat(1501), "\\".repeat(1501), "\ud800"]) {
    const unsafe = { ...input, summary }
    expect(() => buildTree(unsafe)).toThrow()
  }
})

it("binds separate support and omission checks for every reduction, not just the root", () => {
  const tree = buildTree(input)
  for (const node of tree.nodes.filter((n) => n.level > 0)) {
    expect(node).toMatchObject({ support: expect.any(String), omission: expect.any(String) })
  }
})

it("reduces an uneven tree, visits every original exactly once and refuses altered lineage", async () => {
  const tree = buildTree(input)
  expect(tree.levels).toBeGreaterThan(2)
  expect(tree.peak + tree.repair).toBeLessThanOrEqual(32000)
  expect(tree.nodes.at(-1)?.count).toBe(109)
  const path = await mkdtemp(join(tmpdir(), "tree-test-"))
  try {
    const file = join(path, "check.sqlite")
    expect(await executeTree(input, tree, { path: file, mode: "create", limit: 17 })).toMatchObject(
      { complete: false, created: 17 },
    )
    const resume = { path: file, mode: "resume", limit: 255 } as const
    for (const changed of [
      { ...input, omissions: [] },
      { ...input, binding: contentDigest("other") },
    ])
      await expect(executeTree(changed, buildTree(changed), resume)).rejects.toThrow()
    for (const nodes of [
      tree.nodes.slice(1),
      tree.nodes.slice().reverse(),
      tree.nodes.map((n, i) => (i === 110 ? { ...n, children: [] } : n)),
    ])
      await expect(executeTree(input, { ...tree, nodes }, resume)).rejects.toThrow()
    expect(await executeTree(input, tree, resume)).toMatchObject({
      complete: true,
      created: tree.nodes.length - 17,
    })
    expect(await executeTree(input, tree, { ...resume, limit: 0 })).toMatchObject({
      complete: true,
      created: 0,
    })
    const db = new Database(file)
    try {
      db.exec("UPDATE replies SET reply='{}' WHERE position=3")
    } finally {
      db.close()
    }
    await expect(executeTree(input, tree, resume)).rejects.toThrow()
  } finally {
    await rm(path, { recursive: true, force: true })
  }
})

it("refuses missing, duplicate, reordered, overlapping, gapped and excess ranges", () => {
  const [first, ...rest] = input.windows
  if (!first) throw new Error("missing fixture")
  for (const windows of [
    rest,
    [first, ...input.windows],
    input.windows.slice().reverse(),
    [[{ block: 0, start: 1, end: 4 }], ...rest],
    [
      [
        { block: 0, start: 0, end: 2 },
        { block: 0, start: 1, end: 4 },
      ],
      ...rest,
    ],
    Array(129).fill(first),
  ])
    expect(() => buildTree({ ...input, windows })).toThrow()
  expect(() =>
    buildTree({
      ...input,
      source: [...source, ...source],
      windows: [...input.windows, ...input.windows],
    }),
  ).toThrow()
})

it("rejects a rolled-back counter, extra receipt and an uncertain leaf on reopen", async () => {
  const tree = buildTree(input)
  const dir = await mkdtemp(join(tmpdir(), "tree-test-"))
  try {
    for (const [i, mutation] of [
      "UPDATE offline_run SET attempts=0",
      "INSERT INTO replies(position,key) VALUES (999,'invalid')",
      "UPDATE replies SET reply=NULL,hash=NULL WHERE position=1",
    ].entries()) {
      const path = join(dir, `${i}.sqlite`)
      await executeTree(input, tree, { mode: "create", path, limit: 255 })
      const db = new Database(path)
      try {
        db.exec(mutation)
      } finally {
        db.close()
      }
      await expect(executeTree(input, tree, { mode: "resume", path, limit: 255 })).rejects.toThrow()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
