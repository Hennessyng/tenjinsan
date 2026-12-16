import { spawnSync } from "node:child_process"
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const unknown = {
  freshness: "unknown",
  status: "unknown",
  models: "unknown",
  live: false,
  meter: false,
}
const record = JSON.stringify({
  status: "connected",
  catalog: "checked",
  connectionRevision: 3,
  billingRoute: "subscription-provider-managed",
  account: { email: "PRIVATE-CANARY" },
  models: [{ model: "PRIVATE-CANARY", label: "PRIVATE-CANARY" }],
})
let dir: string
let path: string
function change(sql: string) {
  const db = new DatabaseSync(path)
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}
function read(target = path, args = ["--stored-managed-status"]) {
  const result = spawnSync(process.execPath, ["scripts/ten31-status.ts", ...args], {
    input: target,
    encoding: "utf8",
    env: {},
    timeout: 8000,
  })
  expect(result.stderr).toBe("")
  expect(result.stdout).not.toContain("CANARY")
  expect(result.stdout).not.toContain(dir)
  expect(result.status).toBe(0)
  const sanitized: unknown = JSON.parse(result.stdout)
  return sanitized
}
describe.runIf(process.platform === "darwin")("stored managed metadata only", () => {
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "status-control-")))
    path = join(dir, "studio.sqlite")
    const migration = (file: string) =>
      readFileSync(`packages/storage/migrations/${file}.sql`, "utf8")
    const installations = migration("0000_lively_microbe")
      .split("--> statement-breakpoint")
      .find((sql) => sql.includes("CREATE TABLE `installations`"))
    if (!installations) throw new Error("Missing synthetic installation schema")
    change(`PRAGMA foreign_keys=OFF; ${installations} INSERT INTO installations VALUES ('PRIVATE-CANARY','OWNER-CANARY');
      ${migration("0011_maintenance")} ${migration("0012_maintenance_instances")}
      ${migration("0014_subscription_fences")} ${migration("0015_subscription_sessions")}
      CREATE TABLE library_canary(secret TEXT); INSERT INTO library_canary VALUES ('PRIVATE-CANARY');
      INSERT INTO subscription_connections VALUES ('PRIVATE-CANARY','chatgpt-subscription',3);
      INSERT INTO subscription_sessions VALUES ('PRIVATE-CANARY','chatgpt-subscription','${record}');
      INSERT INTO subscription_sessions VALUES ('PRIVATE-CANARY','grok-subscription','not-json');`)
    chmodSync(path, 0o600)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it("only returns stale stored flags and preserves every byte", () => {
    const before = readFileSync(path)
    expect(read()).toEqual({
      ...unknown,
      freshness: "stale",
      status: "connected",
      models: "listed",
    })
    expect(readFileSync(path).equals(before)).toBe(true)
    expect(readdirSync(dir)).toEqual(["studio.sqlite"])
  })
  it("does not infer disconnection or live offers from missing, pending or unchecked state", () => {
    change(
      `UPDATE subscription_sessions SET record_json=json_set(record_json,'$.status','pending') WHERE provider='chatgpt-subscription'`,
    )
    expect(read()).toEqual({ ...unknown, freshness: "stale", status: "pending" })
    change("DELETE FROM subscription_sessions")
    expect(read()).toEqual(unknown)
  })
  it.each([
    "PRAGMA journal_mode=WAL",
    "INSERT INTO maintenance_instances VALUES ('x','worker')",
    "INSERT INTO maintenance_requests VALUES ('x')",
    "UPDATE subscription_connections SET revision=4",
    "UPDATE subscription_sessions SET record_json='{}'",
    "DROP TABLE subscription_sessions; CREATE VIEW subscription_sessions AS SELECT secret AS record_json,'chatgpt-subscription' AS provider,'x' AS installation_id FROM library_canary",
    "PRAGMA foreign_keys=OFF; INSERT INTO installations VALUES ('other','other'); INSERT INTO subscription_sessions VALUES ('other','chatgpt-subscription','{}')",
  ])("refuses unsafe or ambiguous state %s", (sql) => {
    change(sql)
    expect(read()).toEqual(unknown)
  })
  it.each(["-wal", "-journal", "-shm"])("refuses even an empty sidecar %s", (suffix) => {
    writeFileSync(path + suffix, "")
    expect(read()).toEqual(unknown)
  })
  it("refuses a held transaction without a sidecar", () => {
    const db = new DatabaseSync(path)
    try {
      db.exec("BEGIN IMMEDIATE")
      expect(read()).toEqual(unknown)
    } finally {
      db.close()
    }
  })
  it("refuses a read lock, including when no writer is present", () => {
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      db.exec("BEGIN; SELECT 1 FROM installations")
      expect(read()).toEqual(unknown)
    } finally {
      db.close()
    }
  })
  it.each([
    "ALTER TABLE subscription_sessions ADD COLUMN extra TEXT",
    "CREATE TRIGGER fake AFTER UPDATE ON subscription_sessions BEGIN SELECT 1; END",
    "UPDATE subscription_sessions SET record_json=json_set(record_json,'$.models',json('[{}]')) WHERE provider='chatgpt-subscription'",
    "UPDATE subscription_sessions SET record_json=json_set(record_json,'$.models',json('[null]')) WHERE provider='chatgpt-subscription'",
    'UPDATE subscription_sessions SET record_json=replace(record_json,\'"connected"\',\'"connected","status":"pending"\') WHERE provider=\'chatgpt-subscription\'',
    "UPDATE maintenance_gate SET phase='frozen',token='x'",
  ])("rejects malformed or busy fixtures %s", (sql) => {
    change(sql)
    expect(read()).toEqual(unknown)
  })
  it("does not expose a directly executable reader", () => {
    const direct = spawnSync("/usr/bin/python3", ["-ISB", "scripts/ten31-status-reader.py"], {
      input: path,
      env: {},
      encoding: "utf8",
    })
    expect(direct.stdout).toBe("")
    expect(direct.status).not.toBe(0)
  })
  it("distinguishes empty and unchecked without selecting model identifiers", () => {
    change(
      `UPDATE subscription_sessions SET record_json=json_set(record_json,'$.models',json('[]')) WHERE provider='chatgpt-subscription'`,
    )
    expect(read()).toEqual({ ...unknown, freshness: "stale", status: "connected", models: "empty" })
    change(
      `UPDATE subscription_sessions SET record_json=json_set(record_json,'$.catalog','failed') WHERE provider='chatgpt-subscription'`,
    )
    expect(read()).toEqual({ ...unknown, freshness: "stale", status: "connected" })
  })
  it("refuses implicit selection, unsafe permissions and aliases", () => {
    expect(read(path, [])).toEqual(unknown)
    const other = realpathSync(mkdtempSync(join(tmpdir(), "status-control-")))
    try {
      const alias = join(other, "studio.sqlite")
      symlinkSync(path, alias)
      expect(read(alias)).toEqual(unknown)
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
    chmodSync(path, 0o644)
    expect(read()).toEqual(unknown)
    chmodSync(path, 0o600)
    linkSync(path, join(dir, "hard.sqlite"))
    expect(read()).toEqual(unknown)
  })
})
