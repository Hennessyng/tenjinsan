import { contentDigest, Digest } from "@reading-studio/contracts"
import { afterEach, expect, it } from "vitest"
import { captureLibrary, restoreLibrary } from "../src/backup.ts"
import { digest } from "../src/backup-records.ts"
import { Archive } from "../src/backup-schema.ts"
import { archiveTables } from "../src/backup-tables.ts"
import { openDatabase } from "../src/database.ts"
import { deleteLibraryItem, openStorage } from "../src/index.ts"
import { cleanupLibraries, library } from "./backup-fixture.ts"
import { sourceFixtures } from "./fixtures.ts"

afterEach(cleanupLibraries)

function populated() {
  const paths = library("source-owner", true)
  const storage = openStorage(paths)
  const { setup } = sourceFixtures()
  const edition = storage.sources.getEdition(setup.editionId)
  if (!edition) throw new TypeError("Missing fixture edition")
  const saved = storage.sources.appendSetup({
    parentRevisionId: null,
    record: { ...setup, analysis: { ...setup.analysis, editionHash: edition.originalHash } },
  })
  return { storage, paths, saved }
}

it("restores direction history without restoring a grant or a numerical cache", () => {
  const { storage, paths, saved } = populated()
  const evidence = { identity: contentDigest("checked"), chapters: [0] }
  try {
    const first = storage.directions.apply(saved.id, evidence, { kind: "open" })
    if (first.status !== 200) throw new TypeError("Missing initial direction")
    const savedChoice = { kind: "save", binding: first.binding, choice: "order" }
    expect(storage.directions.apply(saved.id, evidence, savedChoice).status).toBe(200)
    storage.proseIndexes.save(saved.id, evidence.identity, "[]")
  } finally {
    storage.close()
  }
  const bytes = captureLibrary(paths)
  const destination = library("destination-owner")
  restoreLibrary(destination, bytes)
  const reopened = openStorage(destination)
  try {
    expect(reopened.directions.apply(saved.id, evidence, { kind: "open" })).toMatchObject({
      choice: "order",
      transmission: "not-sent",
      preview: null,
    })
    expect(reopened.proseIndexes.load(saved.id, evidence.identity)).toBeNull()
    expect(reopened.counts()).toMatchObject({ grants: 0, attempts: 0, jobs: 0 })
  } finally {
    reopened.close()
  }
  deleteLibraryItem(destination, { kind: "project", id: saved.studyId })
  const archive = Archive.parse(JSON.parse(captureLibrary(destination).toString()))
  expect(archive.payload.tables.find((t) => t.name === "reader_directions")?.rows).toEqual([])
})

it("protects directions from replacement and refuses a broken revision chain on read", () => {
  const { storage, paths, saved } = populated()
  const evidence = { identity: contentDigest("checked"), chapters: [0] }
  const { sqlite } = openDatabase(paths.databasePath)
  try {
    const first = storage.directions.apply(saved.id, evidence, { kind: "open" })
    if (first.status !== 200) throw new TypeError("Missing state")
    storage.directions.apply(saved.id, evidence, {
      kind: "save",
      binding: first.binding,
      choice: "order",
    })
    expect(() => sqlite.exec("UPDATE reader_directions SET choice='compare'")).toThrow()
    expect(() => sqlite.exec("DELETE FROM reader_directions")).toThrow()
    sqlite.exec(
      `INSERT INTO reader_directions SELECT setup_id, scope, 3, 'review', choice FROM reader_directions`,
    )
    expect(storage.directions.apply(saved.id, evidence, { kind: "open" }).status).toBe(409)
  } finally {
    sqlite.close()
    storage.close()
  }
})

it("rejects forged direction decisions even with a recomputed archive digest", () => {
  const { storage, paths, saved } = populated()
  storage.close()
  const { payload } = Archive.parse(JSON.parse(captureLibrary(paths).toString()))
  const directions = payload.tables.find((t) => t.name === "reader_directions")
  if (!directions) throw new TypeError("Missing direction table")
  directions.rows.push({
    setup_id: saved.id,
    scope: contentDigest("forged"),
    revision: 1,
    choice: "order",
    decision: "grant",
  })
  const bytes = Buffer.from(JSON.stringify({ digest: digest(JSON.stringify(payload)), payload }))
  const destination = library("new-owner")
  expect(() => restoreLibrary(destination, bytes)).toThrow()
})

it("treats malformed checksummed cache JSON as unavailable", () => {
  const { storage, saved } = populated()
  const key = Digest.parse("1".repeat(64))
  try {
    storage.proseIndexes.save(saved.id, key, "{")
    expect(storage.proseIndexes.load(saved.id, key)).toBeNull()
  } finally {
    storage.close()
  }
})

it.each([10, 11, 12] as const)("restores prior schema %i without granting", (version) => {
  const source = library("source-owner", true)
  const destination = library("new-owner")
  const { payload } = Archive.parse(JSON.parse(captureLibrary(source).toString()))
  const tables = archiveTables(version).map((table) =>
    payload.tables.find((t) => t.name === table.name),
  )
  const prior = { ...payload, schemaVersion: version, tables }
  const bytes = Buffer.from(
    JSON.stringify({ digest: digest(JSON.stringify(prior)), payload: prior }),
  )
  restoreLibrary(destination, bytes)
  const restored = openStorage(destination)
  try {
    expect(restored.sources.listStudiesByEdition("edition-1")[0]?.ownerId).toBe("new-owner")
    expect(restored.counts().grants).toBe(0)
  } finally {
    restored.close()
  }
})
