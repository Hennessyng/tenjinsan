import { rmSync } from "node:fs"
import { PublicationOutput } from "@reading-studio/contracts"
import type Database from "better-sqlite3"
import { z } from "zod"
import { ContractBoundaryError } from "./errors.ts"
import { holderState, workerIdentity, workerPath } from "./maintenance-process-lock.ts"

type Running = Extract<PublicationOutput, { state: "running" }>

export function renderOwner(db: Database.Database, admission?: string) {
  const worker = workerIdentity(db)
  if (!worker) return undefined
  const active = db.prepare("SELECT token FROM maintenance_requests WHERE token=?")
  if (!admission || !active.get(admission)) throw new ContractBoundaryError("worker admission")
  return { worker, admission }
}

export function ownsRender(db: Database.Database, output: Running) {
  return output.owner?.worker === workerIdentity(db)
}

export function unowned({ owner, ...record }: Running) {
  return record
}

export function recoverRenders(db: Database.Database, study?: string) {
  if (!workerIdentity(db)) return
  const rows = db
    .prepare(`SELECT o.record_json FROM publication_outputs o JOIN publication_snapshots s
      ON s.publication_id=o.publication_id WHERE o.state='running' AND (? IS NULL OR s.study_id=?)`)
    .all(study ?? null, study ?? null)
  for (const row of rows) {
    const { record_json } = z.object({ record_json: z.string() }).parse(row)
    const output = PublicationOutput.parse(JSON.parse(record_json))
    if (output.state !== "running" || !output.owner) continue
    const { worker, admission } = output.owner
    const path = workerPath(db.name, worker)
    if (holderState(path) !== "dead") continue
    const queued = PublicationOutput.parse({ ...unowned(output), state: "queued", expiresAt: null })
    const recovered = db
      .transaction(() => {
        const registered = db.prepare(
          "SELECT id FROM maintenance_instances WHERE id=? AND role='worker'",
        )
        if (!registered.get(worker)) return false
        const result = db
          .prepare(`UPDATE publication_outputs SET state='queued', record_json=?
            WHERE id=? AND state='running' AND record_json=? AND bytes IS NULL`)
          .run(JSON.stringify(queued), output.id, record_json)
        if (!result.changes) return false
        db.prepare("DELETE FROM maintenance_requests WHERE token=?").run(admission)
        db.prepare("DELETE FROM maintenance_instances WHERE id=? AND role='worker'").run(worker)
        return true
      })
      .immediate()
    if (recovered) rmSync(path, { force: true })
  }
}

export function expireRender(db: Database.Database, output: PublicationOutput): PublicationOutput {
  if (output.state !== "running" || Date.parse(output.expiresAt) > Date.now()) return output
  const { owner, ...record } = output
  if (owner && holderState(workerPath(db.name, owner.worker)) === "dead") return output
  const failed = PublicationOutput.parse({
    ...record,
    state: "failed",
    error: "interrupted-or-timeout",
  })
  const result = db
    .prepare(`UPDATE publication_outputs SET state='failed', record_json=? WHERE id=? AND state='running'
    AND json_extract(record_json,'$.owner.worker') IS ? AND json_extract(record_json,'$.expiresAt')=?`)
    .run(JSON.stringify(failed), output.id, owner?.worker ?? null, output.expiresAt)
  if (result.changes) return failed
  const row = db.prepare("SELECT record_json FROM publication_outputs WHERE id=?").get(output.id)
  return PublicationOutput.parse(
    JSON.parse(z.object({ record_json: z.string() }).parse(row).record_json),
  )
}
