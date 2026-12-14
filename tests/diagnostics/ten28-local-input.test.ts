import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { openLocalInput } from "./ten28-local-input.ts"
import { requireReview, summaryAudit } from "./ten28-local-summary.ts"

it("accepts an explicit external EPUB and a root basename only for books", async () => {
  const base = await mkdtemp(join(tmpdir(), "ten28-synthetic-"))
  try {
    const root = join(base, "repo")
    await mkdir(root)
    const outside = join(base, "outside book.epub")
    await writeFile(outside, "outside")
    await writeFile(join(root, "root.epub"), "root")
    await using local = await openLocalInput("root.epub", "book", root)
    await using external = await openLocalInput(outside, "book", root)
    expect((await local.stat()).size).toBe(4)
    expect((await external.stat()).size).toBe(7)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

it("rejects inside paths, indirect paths, non-files and relative evidence", async () => {
  const base = await mkdtemp(join(tmpdir(), "ten28-synthetic-"))
  try {
    const root = join(base, "repo")
    await mkdir(root)
    const inside = join(root, "inside.epub")
    const linked = join(base, "link.epub")
    const alias = join(base, "alias")
    await writeFile(inside, "synthetic")
    await symlink(inside, linked)
    await symlink(root, alias, "dir")
    for (const kind of ["book", "evidence"] as const) {
      for (const path of [inside, linked, join(alias, "inside.epub"), "../inside.epub", base]) {
        await expect(openLocalInput(path, kind, root)).rejects.toThrow()
      }
    }
    await expect(openLocalInput("inside.epub", "evidence", root)).rejects.toThrow()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

it("only permits not-evaluated when all optional inputs are absent", () => {
  const missing = summaryAudit([])
  expect(() => requireReview(missing, {})).not.toThrow()
  for (const inputs of [
    { TEN28_REVIEW: "x" },
    { TEN28_REVIEW_SHA256: "x" },
    { TEN28_SUMMARY: "" },
  ]) {
    expect(() => requireReview(missing, inputs)).toThrow()
  }
})
