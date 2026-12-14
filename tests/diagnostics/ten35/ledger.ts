import { writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import Database from "better-sqlite3"
import { z } from "zod"
import type { Stage } from "./frames.ts"

const Receipt = z.object({
  stage: z.enum(["interpret", "check"]),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  bytes: z.number(),
  answerBytes: z.number(),
  receivedBytes: z.number(),
  usage: z.number().nullable(),
  elapsed: z.number(),
  complete: z.number(),
})
type Receipt = z.infer<typeof Receipt>

export class Ledger {
  private constructor(
    private readonly directory: string,
    private db: Database.Database,
  ) {}

  static async fresh() {
    const directory = await mkdtemp(join(tmpdir(), "ten35-offline-"))
    const path = join(directory, "attempts.sqlite")
    writeFileSync(path, "", { flag: "wx", mode: 0o600 })
    const db = new Database(path, { fileMustExist: true })
    db.pragma("synchronous = FULL")
    db.exec(`CREATE TABLE run (open INTEGER, reserved INTEGER);
      INSERT INTO run VALUES (1,0);
      CREATE TABLE attempts(stage TEXT PRIMARY KEY, digest TEXT, bytes INTEGER,
        answerBytes INTEGER DEFAULT 0, receivedBytes INTEGER DEFAULT 0, usage INTEGER,
        elapsed INTEGER DEFAULT 0, complete INTEGER DEFAULT 0)`)
    return new Ledger(directory, db)
  }

  reserve(available: number) {
    return (
      available >= 2 &&
      this.db.prepare("UPDATE run SET reserved=2 WHERE open=1 AND reserved=0").run().changes === 1
    )
  }

  claim(stage: Stage, digest: string, bytes: number) {
    const insert = this.db.prepare(`INSERT INTO attempts(stage,digest,bytes)
      SELECT ?,?,? FROM run WHERE open=1 AND reserved=2 AND
      (SELECT COUNT(*) FROM attempts)=? AND NOT EXISTS(SELECT 1 FROM attempts WHERE complete=0)`)
    return insert.run(stage, digest, bytes, stage === "interpret" ? 0 : 1).changes === 1
  }

  finish(data: Receipt) {
    const update = this.db.prepare(`UPDATE attempts SET answerBytes=?,receivedBytes=?,usage=?,
      elapsed=?,complete=? WHERE stage=? AND digest=? AND complete=0`)
    return (
      update.run(
        data.answerBytes,
        data.receivedBytes,
        data.usage,
        data.elapsed,
        data.complete,
        data.stage,
        data.digest,
      ).changes === 1
    )
  }

  restart() {
    this.db.close()
    this.db = new Database(join(this.directory, "attempts.sqlite"), { fileMustExist: true })
    this.db.exec("UPDATE run SET open=0")
  }

  report(outcome: "pass" | "wrong" | "unknown") {
    this.db.exec("UPDATE run SET open=0")
    const receipts = Receipt.array().parse(
      this.db.prepare("SELECT * FROM attempts ORDER BY rowid").all(),
    )
    const [first, last] = receipts
    return {
      outcome,
      live: false,
      certified: false,
      starts: receipts.length,
      delta: first && last ? last.bytes - first.bytes : null,
      receipts,
    }
  }

  async dispose() {
    this.db.close()
    await rm(this.directory, { recursive: true, force: true })
  }
}
