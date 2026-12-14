import { contentDigest, Digest, type SetupRevisionId } from "@reading-studio/contracts"
import { z } from "zod"
import type { StorageContext } from "./database.ts"

const Row = z.object({ checksum: Digest, payload: z.string() })

export class ProseIndexes {
  constructor(private readonly context: StorageContext) {}

  load(setup: SetupRevisionId, identity: Digest): unknown {
    const row = this.context.sqlite
      .prepare("SELECT checksum, payload FROM prose_indexes WHERE setup_id=? AND identity=?")
      .get(setup, identity)
    const parsed = Row.safeParse(row)
    if (!parsed.success || contentDigest(identity + parsed.data.payload) !== parsed.data.checksum)
      return null
    try {
      return JSON.parse(parsed.data.payload)
    } catch (error) {
      if (error instanceof SyntaxError) return null
      throw error
    }
  }

  save(setup: SetupRevisionId, identity: Digest, payload: string) {
    this.context.sqlite
      .prepare(
        `INSERT INTO prose_indexes (setup_id, identity, checksum, payload) VALUES (?, ?, ?, ?)
         ON CONFLICT(setup_id) DO UPDATE SET identity=excluded.identity,
           checksum=excluded.checksum, payload=excluded.payload`,
      )
      .run(setup, identity, contentDigest(identity + payload), payload)
  }
}
