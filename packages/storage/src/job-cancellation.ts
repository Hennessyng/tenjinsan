import { GenerationRun, type Job } from "@reading-studio/contracts"
import { desc, eq } from "drizzle-orm"
import { ExecutionTransitionError } from "./errors.ts"
import {
  cancelledJob,
  type ExecutionStateStore,
  type LoadedJob,
  transitionAttempt,
} from "./execution-state.ts"
import { parseInput } from "./records.ts"
import { externalAttempts } from "./schema/index.ts"

export function cancelJob(state: ExecutionStateStore, loaded: LoadedJob): Job {
  const run = state.loadRun(loaded.record.runId)
  const latest = state.context.db
    .select()
    .from(externalAttempts)
    .where(eq(externalAttempts.runId, loaded.record.runId))
    .orderBy(desc(externalAttempts.reservation))
    .get()
  const job = cancelledJob({
    ...loaded,
    record: {
      ...loaded.record,
      usage:
        latest?.state === "dispatching" || latest?.state === "outcome_unknown"
          ? { kind: "unknown" }
          : loaded.record.usage,
    },
  })
  if (latest?.state === "dispatching") {
    const attempt = state.loadAttempt(latest.id)
    if (attempt.state !== "dispatching")
      throw new ExecutionTransitionError("attempt", attempt.id, "dispatching")
    state.writeAttempt(
      transitionAttempt(attempt, {
        state: "outcome_unknown",
        dispatchedAt: attempt.dispatchedAt,
        usage: { kind: "unknown" },
        resolution: "stop-approved",
      }),
    )
  } else if (latest?.state === "outcome_unknown") {
    const attempt = state.loadAttempt(latest.id)
    if (attempt.state === "outcome_unknown" && attempt.resolution === "awaiting-owner")
      state.writeAttempt(
        transitionAttempt(attempt, {
          state: "outcome_unknown",
          dispatchedAt: attempt.dispatchedAt,
          usage: { kind: "unknown" },
          resolution: "stop-approved",
        }),
      )
  }
  state.writeRun(parseInput(GenerationRun, { ...run, state: "cancelled" }, "run cancel"))
  state.writeJob(job, loaded.fence)
  return job
}
