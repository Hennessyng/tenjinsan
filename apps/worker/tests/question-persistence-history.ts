import { randomUUID } from "node:crypto"
import { contentDigest, type Job } from "@reading-studio/contracts"
import { interpretationVerified } from "@reading-studio/generation"
import type { Storage } from "@reading-studio/storage"
import { completeWholeBook, wholeBookFixture } from "./whole-book-fixture.ts"

export async function verifiedQuestionHistory() {
  const fixture = await wholeBookFixture()
  try {
    const { analysis } = await completeWholeBook(fixture)
    const setup = fixture.storage.sources.getSetup("setup-whole")
    const grant = fixture.storage.sources.getGrant("grant-whole")
    const normalization = fixture.storage.sources.getNormalization("normalization-1")
    if (!setup || !grant || !normalization || analysis.status !== "successful")
      throw new TypeError("Missing verified question history")
    return { setup, grant, normalization, analysis }
  } finally {
    await fixture.close()
  }
}

export function recordQuestionCheck(
  storage: Storage,
  job: Extract<Job, { state: "running" }>,
  output: unknown,
) {
  if (interpretationVerified(storage, job)) throw new TypeError("Expected a new original check")
  const now = job.lease.heartbeatAt
  const check = storage.execution.claimNextJob({
    token: randomUUID(),
    now,
    expiresAt: job.lease.expiresAt,
  })
  const identity = contentDigest(JSON.stringify([job.id, contentDigest(JSON.stringify(output))]))
  if (check?.state !== "running" || check.id !== `check-${identity}`)
    throw new TypeError("Wrong original check")
  const lease = { jobId: check.id, token: check.lease.token, fence: check.lease.fence, now }
  const reservation = storage.execution.reserveAttempt({
    ...lease,
    attemptId: randomUUID(),
    preparedAt: now,
  })
  if (reservation.kind !== "prepared") throw new TypeError("Check reservation refused")
  const attemptId = reservation.attempt.id
  const text = JSON.stringify({
    decisions: [
      {
        id: `interpretation-${identity}`,
        verdict: "supported",
        explanation: "Synthetic recorded original check",
      },
    ],
  })
  const usage = { kind: "known" as const, inputTokens: 10, outputTokens: 10 }
  storage.execution.markAttemptDispatching({ ...lease, attemptId, dispatchedAt: now })
  storage.execution.recordAttemptReceipt({
    ...lease,
    attemptId,
    receivedAt: now,
    usage,
    responseBody: Buffer.from(JSON.stringify({ kind: "output", text, usage })),
  })
  storage.execution.completeJob({ ...lease, resultHash: contentDigest(text) })
}
