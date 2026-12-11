import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { captureLibrary, restoreLibrary } from "../src/backup.ts"
import { digest } from "../src/backup-records.ts"
import { Archive } from "../src/backup-schema.ts"
import { deleteLibraryItem } from "../src/library-deletion.ts"
import { openStorage } from "../src/storage.ts"
import { sharedBudgetFixture } from "./shared-budget-fixture.ts"

const resources: ReturnType<typeof sharedBudgetFixture>[] = []
const directories: string[] = []
afterEach(() => {
  for (const item of resources.splice(0)) item.fixture.close()
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
})
function given() {
  const item = sharedBudgetFixture()
  resources.push(item)
  item.fixture.storage.liveStudyBudget.adopt(item.adoption)
  const directory = mkdtempSync(join(tmpdir(), "shared-budget-restore-"))
  directories.push(directory)
  const destination = {
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  }
  const empty = openStorage(destination)
  empty.libraryOwnerId()
  empty.close()
  return { ...item, destination }
}
it("blocks a standalone guarded backup rather than dropping its unadopted spend policy", () => {
  // Given
  const item = sharedBudgetFixture()
  resources.push(item)
  // When / Then
  expect(() => captureLibrary(item.fixture.options)).toThrow("preserved shared ledger")
})
it("restores spend and retirements as inert authority, never a fresh allowance", () => {
  // Given
  const { fixture, adoption, destination, prepareNext } = given()
  const next = prepareNext()
  fixture.storage.liveStudyBudget.approve({ ownerId: "owner-1", target: next })
  fixture.reopen(next)
  const archive = captureLibrary(fixture.options)
  // When
  restoreLibrary(destination, archive)
  const restored = openStorage(destination)
  // Then
  try {
    expect(restored.liveStudyBudget.status(adoption.id)).toMatchObject({
      used: 3,
      remaining: 17,
      kind: "restored",
    })
    expect(restored.liveStudyGuard.includes(fixture.target.setupRevisionId)).toBe(false)
    expect(restored.liveStudyGuard.includes(next.setupRevisionId)).toBe(false)
    expect(() => restored.liveStudyBudget.adopt(adoption)).toThrow()
    expect(() => restored.liveStudyGuard.assertActive(fixture.target.setupRevisionId)).toThrow(
      "restored",
    )
    expect(restored.execution.listSetupJobs(fixture.target.setupRevisionId)).toHaveLength(2)
    expect(() => openStorage({ ...destination, liveStudyTarget: fixture.target })).toThrow()
    expect(() => openStorage({ ...destination, liveStudyTarget: next })).toThrow()
    expect(() => deleteLibraryItem(destination, { kind: "project", id: next.studyId })).toThrow(
      "shared budget",
    )
    expect(() => captureLibrary(destination)).not.toThrow()
  } finally {
    restored.close()
  }
})

it.each(["drop-table", "drop-retirement", "drop-ledger-rows", "refund", "old-schema"])(
  "rejects %s archive even with a recomputed outer digest",
  (kind) => {
    // Given
    const { fixture, destination } = given()
    const archive = Archive.parse(JSON.parse(captureLibrary(fixture.options).toString()))
    const payload = {
      ...archive.payload,
      schemaVersion: kind === "old-schema" ? 10 : archive.payload.schemaVersion,
      tables: archive.payload.tables
        .filter((table) => kind !== "drop-table" || table.name !== "live_study_budgets")
        .map((table) => ({
          ...table,
          rows:
            (kind === "drop-retirement" && table.name === "live_study_retirements") ||
            (kind === "drop-ledger-rows" &&
              [
                "live_study_budgets",
                "live_study_budget_members",
                "live_study_retirements",
                "live_study_budget_approvals",
              ].includes(table.name))
              ? []
              : kind === "refund" && table.name === "live_study_budgets"
                ? table.rows.map((row) => ({ ...row, reserved_total: 0 }))
                : table.rows,
        })),
    }
    // When / Then
    expect(() =>
      restoreLibrary(
        destination,
        Buffer.from(JSON.stringify({ digest: digest(JSON.stringify(payload)), payload })),
      ),
    ).toThrow()
    const storage = openStorage(destination)
    expect(storage.counts().studies).toBe(0)
    storage.close()
  },
)
