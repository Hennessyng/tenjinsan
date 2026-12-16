import { writeFileSync } from "node:fs"
import { contentDigest, type Digest } from "@reading-studio/contracts"
import Database from "better-sqlite3"
import { z } from "zod"

export type OfflineRun = {
  readonly mode: "create" | "resume"
  readonly path: string
  readonly limit: number
}

export class OfflineStop extends Error {
  constructor(readonly reason: "paused" | "stale" | "uncertain" | "corrupt") {
    super(reason)
  }
}

const Row = z.object({ key: z.string(), reply: z.string().nullable(), hash: z.string().nullable() })

export class OfflineReceipts {
  private readonly db: Database.Database
  private position = 0
  private started = 0

  constructor(private readonly run: OfflineRun) {
    if (!Number.isSafeInteger(run.limit) || run.limit < 0) throw new OfflineStop("stale")
    if (run.mode === "create") writeFileSync(run.path, "", { flag: "wx", mode: 0o600 })
    this.db = new Database(run.path, { fileMustExist: true })
  }

  bind(binding: Digest, maximum = Number.MAX_SAFE_INTEGER) {
    this.db.pragma("synchronous = FULL")
    if (this.run.mode === "create") {
      this.db.exec(`CREATE TABLE offline_run(binding TEXT PRIMARY KEY, attempts INTEGER NOT NULL);
        CREATE TABLE replies(position INTEGER PRIMARY KEY, key TEXT NOT NULL, reply TEXT, hash TEXT)`)
      this.db.prepare("INSERT INTO offline_run VALUES (?,0)").run(binding)
    }
    const row = this.db.prepare("SELECT attempts FROM offline_run WHERE binding=?").get(binding)
    if (!row) throw new OfflineStop("stale")
    const consistent = this.db
      .prepare(`SELECT 1 FROM offline_run WHERE binding=?
      AND (SELECT count(*) FROM offline_run)=1 AND attempts BETWEEN 0 AND ?
      AND attempts=(SELECT count(*) FROM replies)
      AND NOT EXISTS (SELECT 1 FROM replies WHERE position < 1 OR position > offline_run.attempts)`)
      .get(binding, maximum)
    if (!consistent) throw new OfflineStop("corrupt")
  }

  async next(request: Digest, respond: () => unknown): Promise<unknown> {
    const position = ++this.position
    const key = contentDigest(JSON.stringify([position, request]))
    const claim = this.db.transaction(() => {
      const saved = this.db.prepare("SELECT * FROM replies WHERE position=?").get(position)
      if (saved) return Row.parse(saved)
      if (this.started >= this.run.limit) throw new OfflineStop("paused")
      const advance = "UPDATE offline_run SET attempts=attempts+1 WHERE attempts=?"
      if (this.db.prepare(advance).run(position - 1).changes !== 1) throw new OfflineStop("corrupt")
      this.db.prepare("INSERT INTO replies(position,key) VALUES (?,?)").run(position, key)
      return null
    })
    const prior = claim.immediate()
    if (prior) {
      if (prior.key !== key) throw new OfflineStop("stale")
      if (prior.reply === null) throw new OfflineStop("uncertain")
      if (contentDigest(key + prior.reply) !== prior.hash) throw new OfflineStop("corrupt")
      return JSON.parse(prior.reply)
    }
    this.started++
    const result = await respond()
    if (result == null) throw new OfflineStop("uncertain")
    const reply = JSON.stringify(z.json().parse(result))
    const finish = "UPDATE replies SET reply=?, hash=? WHERE position=? AND key=? AND reply IS NULL"
    const saved = this.db.prepare(finish).run(reply, contentDigest(key + reply), position, key)
    if (saved.changes !== 1) throw new OfflineStop("uncertain")
    return JSON.parse(reply)
  }

  close() {
    this.db.close()
  }
}
