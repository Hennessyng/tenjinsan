import { z } from "zod"
import { openStorage } from "../src/storage.ts"

const send = process.send?.bind(process)
if (!send) throw new TypeError("Reservation fixture requires IPC")
process.once("message", (raw: unknown) => {
  const input = z
    .object({
      options: z.object({ databasePath: z.string(), privateDataRoot: z.string() }),
      target: z.unknown(),
      lease: z.object({ jobId: z.string(), token: z.string(), fence: z.number(), now: z.string() }),
      attemptId: z.string(),
    })
    .parse(raw)
  const storage = openStorage({ ...input.options, liveStudyTarget: input.target })
  process.once("message", () => {
    try {
      const result = storage.execution.reserveAttempt({
        ...input.lease,
        preparedAt: input.lease.now,
        attemptId: input.attemptId,
      })
      send(result.kind)
    } finally {
      storage.close()
      process.disconnect?.()
    }
  })
  send("ready")
})
