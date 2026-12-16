import { randomUUID } from "node:crypto"
import { mkdirSync, realpathSync, rmSync } from "node:fs"
import { dirname, resolve } from "node:path"
import Database from "better-sqlite3"
import { z } from "zod"
import { BackupError } from "./backup-schema.ts"

function lockPath(databasePath: string, kind: "maintenance-lock" | "maintenance-operator"): string {
  return `${realpathSync(databasePath)}.${kind}.sqlite`
}

function requireRollbackLock(lock: Database.Database): void {
  const mode: unknown = lock.pragma("journal_mode", { simple: true })
  if (mode !== "delete")
    throw new BackupError("recovery refused: process lock is not a rollback-journal database")
}

function holdSharedLock(path: string): Database.Database {
  const lock = new Database(path, { timeout: 5_000 })
  try {
    requireRollbackLock(lock)
    lock.exec("CREATE TABLE IF NOT EXISTS instance_lock (id INTEGER PRIMARY KEY)")
    lock.exec("BEGIN")
    lock.prepare("SELECT COUNT(*) FROM instance_lock").get()
    return lock
  } catch (error) {
    lock.close()
    throw error
  }
}

export function holdMaintenanceProcess(databasePath: string): Database.Database {
  mkdirSync(dirname(resolve(databasePath)), { recursive: true })
  new Database(databasePath).close()
  return holdSharedLock(lockPath(databasePath, "maintenance-lock"))
}

export function holdMaintenanceOperator(databasePath: string): Database.Database {
  return holdSharedLock(lockPath(databasePath, "maintenance-operator"))
}

export function maintenanceHolderState(databasePath: string): "active" | "dead" | "unverified" {
  return holderState(lockPath(databasePath, "maintenance-operator"))
}

export function workerPath(databasePath: string, id: string): string {
  return `${realpathSync(databasePath)}.worker-${z.uuid().parse(id)}.sqlite`
}

function holdWorker(databasePath: string, id: string): Database.Database {
  return holdSharedLock(workerPath(databasePath, id))
}

export function holderState(path: string): "active" | "dead" | "unverified" {
  let lock: Database.Database
  try {
    lock = new Database(path, {
      fileMustExist: true,
      timeout: 100,
    })
  } catch (error) {
    if (error instanceof Error) return "unverified"
    throw error
  }
  try {
    requireRollbackLock(lock)
    try {
      lock.exec("BEGIN EXCLUSIVE")
      return "dead"
    } catch (error) {
      if (z.object({ code: z.literal("SQLITE_BUSY") }).safeParse(error).success) return "active"
      throw error
    }
  } finally {
    lock.close()
  }
}

export type MaintenanceInstanceRole = "api" | "worker" | "auth" | "storage" | "operator"

const workers = new WeakMap<Database.Database, { id: string; lock: Database.Database }>()

export function workerIdentity(sqlite: Database.Database) {
  return workers.get(sqlite)?.id
}

export function registerMaintenanceInstance(
  sqlite: Database.Database,
  role: MaintenanceInstanceRole,
): string {
  if (role === "worker") {
    const stale = sqlite
      .prepare(`SELECT id FROM maintenance_instances WHERE role='worker'
      AND NOT EXISTS (SELECT 1 FROM publication_outputs WHERE state='running'
        AND json_extract(record_json,'$.owner.worker')=maintenance_instances.id)`)
      .all()
    for (const row of stale) {
      const { id } = z.object({ id: z.uuid() }).parse(row)
      const path = workerPath(sqlite.name, id)
      if (holderState(path) !== "dead") continue
      const removed = sqlite
        .prepare(`DELETE FROM maintenance_instances WHERE role='worker' AND id=?
        AND NOT EXISTS (SELECT 1 FROM publication_outputs WHERE state='running'
          AND json_extract(record_json,'$.owner.worker')=?)`)
        .run(id, id)
      if (removed.changes) rmSync(path, { force: true })
    }
  }
  const id = randomUUID()
  const lock = role === "worker" ? holdWorker(sqlite.name, id) : null
  try {
    sqlite.prepare("INSERT INTO maintenance_instances (id, role) VALUES (?, ?)").run(id, role)
    if (lock) workers.set(sqlite, { id, lock })
  } catch (error) {
    lock?.close()
    throw error
  }
  return id
}

export function releaseMaintenanceInstance(sqlite: Database.Database, id: string): void {
  sqlite.prepare("DELETE FROM maintenance_instances WHERE id = ?").run(id)
  const worker = workers.get(sqlite)
  if (worker?.id === id) {
    workers.delete(sqlite)
    worker.lock.close()
    rmSync(workerPath(sqlite.name, id), { force: true })
  }
}

export function recoverWithQuiescence<T>(databasePath: string, operation: () => T): T {
  let lock: Database.Database
  try {
    lock = new Database(lockPath(databasePath, "maintenance-lock"), {
      fileMustExist: true,
      timeout: 100,
    })
  } catch (error) {
    if (error instanceof Error) {
      throw new BackupError("recovery refused: shared process lock missing or inaccessible")
    }
    throw error
  }
  try {
    requireRollbackLock(lock)
    try {
      lock.exec("BEGIN EXCLUSIVE")
    } catch (error) {
      if (z.object({ code: z.literal("SQLITE_BUSY") }).safeParse(error).success)
        throw new BackupError(
          "recovery refused: active API, worker, or maintenance process; stop all writers first",
        )
      throw error
    }
    return operation()
  } finally {
    lock.close()
  }
}
