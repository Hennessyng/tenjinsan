import { parentPort, workerData } from "node:worker_threads"
import { z } from "zod"
import { openStorage } from "../src/index.ts"

const port = parentPort
if (!port) throw new TypeError("Reservation test requires parent port")
const input = z
  .object({
    options: z.object({ databasePath: z.string(), privateDataRoot: z.string() }),
    target: z.unknown(),
    lease: z.object({ jobId: z.string(), token: z.string(), fence: z.number(), now: z.string() }),
    attemptId: z.string(),
  })
  .parse(workerData)
const storage = openStorage({ ...input.options, liveStudyTarget: input.target })
port.once("message", () => {
  try {
    const result = storage.execution.reserveAttempt({
      ...input.lease,
      preparedAt: input.lease.now,
      attemptId: input.attemptId,
    })
    port.postMessage(result.kind)
  } finally {
    storage.close()
    port.close()
  }
})
port.postMessage("ready")
