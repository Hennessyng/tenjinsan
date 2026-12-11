import { randomUUID } from "node:crypto"
import { contentDigest } from "@reading-studio/contracts"
import Database from "better-sqlite3"
import { afterEach, expect, it } from "vitest"
import { deleteLibraryItem } from "../src/library-deletion.ts"
import { sharedBudgetFixture } from "./shared-budget-fixture.ts"

const resources: ReturnType<typeof sharedBudgetFixture>[] = []
afterEach(() => {
  for (const item of resources.splice(0)) item.fixture.close()
})
function given() {
  const item = sharedBudgetFixture()
  resources.push(item)
  return item
}

it("refuses incomplete unguarded reservation metadata even if raw attempt totals happen to match", () => {
  // Given
  const item = given()
  item.unguardedPriorAttempt()
  const db = new Database(item.fixture.options.databasePath)
  db.prepare("DELETE FROM external_attempts WHERE run_id='unguarded-run'").run()
  const before = item.history()
  // When / Then
  try {
    expect(() => item.fixture.storage.liveStudyBudget.adopt(item.adoption)).toThrow(
      "counter-unknown",
    )
    expect(item.history()).toBe(before)
    expect(db.prepare("SELECT COUNT(*) AS count FROM live_study_budgets").get()).toEqual({
      count: 0,
    })
  } finally {
    db.close()
  }
})

it("refuses adoption before writing a ledger when same-source unguarded attempts exist", () => {
  // Given
  const item = given()
  item.unguardedPriorAttempt()
  const before = item.history()
  // When / Then
  expect(() => item.fixture.storage.liveStudyBudget.adopt(item.adoption)).toThrow("counter-unknown")
  expect(item.history()).toBe(before)
  const db = new Database(item.fixture.options.databasePath, { readonly: true })
  try {
    expect(db.prepare("SELECT COUNT(*) AS count FROM live_study_budgets").get()).toEqual({
      count: 0,
    })
  } finally {
    db.close()
  }
})

it("status rejects a legacy undercount using the exact owner/source attempt scope", () => {
  // Given
  const item = given()
  item.unguardedPriorAttempt()
  const db = new Database(item.fixture.options.databasePath)
  db.prepare("INSERT INTO live_study_budgets VALUES (?,?,?,20,3,'live',?)").run(
    item.adoption.id,
    item.adoption.ownerId,
    item.adoption.sourceHash,
    JSON.stringify(item.adoption),
  )
  db.prepare("INSERT INTO live_study_budget_members VALUES (?,?)").run(
    item.fixture.target.authorizationId,
    item.adoption.id,
  )
  // When / Then
  try {
    expect(() => item.fixture.storage.liveStudyBudget.status(item.adoption.id)).toThrow(
      "counter-unknown",
    )
  } finally {
    db.close()
  }
})

it.each(["source", "project"] as const)(
  "blocks maintenance %s deletion before triggers can be removed",
  (kind) => {
    // Given
    const item = given()
    item.fixture.storage.liveStudyBudget.adopt(item.adoption)
    const before = item.history()
    // When / Then
    expect(() =>
      deleteLibraryItem(item.fixture.options, {
        kind,
        id: kind === "source" ? item.setup.editionId : item.setup.studyId,
      }),
    ).toThrow("shared budget")
    expect(item.history()).toBe(before)
    expect(item.fixture.storage.liveStudyBudget.status(item.adoption.id)).toMatchObject({
      used: 3,
      remaining: 17,
    })
  },
)

it("refuses owner-level unbudgeted arming even for a different source", () => {
  // Given
  const item = given()
  item.fixture.storage.liveStudyBudget.adopt(item.adoption)
  const other = item.fixture.storage.sources.getSetup("setup-old")
  if (!other) throw new TypeError("Other source fixture missing")
  const setup = {
    ...item.setup,
    id: "setup-other-arm",
    studyId: "study-other-arm",
    editionId: other.editionId,
    analysis: {
      ...item.setup.analysis,
      editionHash: other.analysis.editionHash,
      normalizationRevisionId: other.analysis.normalizationRevisionId,
    },
  }
  item.fixture.storage.sources.createStudy({
    id: setup.studyId,
    ownerId: "owner-1",
    editionId: setup.editionId,
  })
  item.fixture.storage.sources.appendSetup({ record: setup, parentRevisionId: null })
  // When / Then
  expect(() =>
    item.fixture.reopen({
      ...item.fixture.target,
      authorizationId: randomUUID(),
      studyId: setup.studyId,
      setupRevisionId: setup.id,
      sourceHash: setup.analysis.editionHash,
    }),
  ).toThrow("budget-mismatch")
  const db = new Database(item.fixture.options.databasePath)
  const target = {
    ...item.fixture.target,
    authorizationId: randomUUID(),
    studyId: setup.studyId,
    setupRevisionId: setup.id,
    sourceHash: setup.analysis.editionHash,
  }
  try {
    expect(() =>
      db
        .prepare("INSERT INTO live_study_guards VALUES (?,?,?,?,?,20,0)")
        .run(
          target.authorizationId,
          target.studyId,
          target.setupRevisionId,
          JSON.stringify(target),
          contentDigest(JSON.stringify(setup)),
        ),
    ).toThrow("shared budget")
  } finally {
    db.close()
  }
})
