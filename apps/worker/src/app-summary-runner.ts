import { randomUUID } from "node:crypto"
import {
  APP_SUMMARY_POLICY,
  AppSummaryOutput,
  contentDigest,
  type Job,
} from "@reading-studio/contracts"
import { summaryRequest } from "@reading-studio/generation/app-summary"
import {
  inputCoverage,
  localRequestBytes,
  type ProviderAuthority,
  ProviderError,
  ProviderReceipt,
  reviewedSourceBlocks,
  type StructuredStage,
} from "@reading-studio/providers"
import { AppSummaryAdapter, authorizeAppSummary } from "@reading-studio/providers/app-summary"

export class AppSummaryRunner {
  constructor(private readonly authority: ProviderAuthority & { readonly clock: () => Date }) {}

  async execute(
    job: Extract<Job, { readonly state: "running" }>,
    stage: StructuredStage,
  ): Promise<Job> {
    const { storage, clock } = this.authority
    const execution = storage.execution
    const lease = () => ({
      jobId: job.id,
      token: job.lease.token,
      fence: job.lease.fence,
      now: clock().toISOString(),
    })
    const cancelled = () => execution.getJob(job.id)?.cancellationRequested || stage.signal?.aborted
    const fail = (code: string) =>
      cancelled()
        ? execution.cancelClaimedJob(lease())
        : execution.failProviderJob({ lease: lease(), code, retryable: false })
    try {
      if (cancelled()) return execution.cancelClaimedJob(lease())
      const { setup, normalization } = authorizeAppSummary(this.authority, job)
      const request = summaryRequest(setup, storage, stage.signal)
      if (localRequestBytes("chatgpt-subscription", request) > APP_SUMMARY_POLICY.maxRequestBytes)
        return fail("summary-request-limit")
      const run = execution.getRun(job.runId)
      if (
        run?.budget.maxCalls !== 1 ||
        run.budget.maxSchemaRepairs !== 0 ||
        run.budget.maxTransientRetries !== 0
      )
        return fail("summary-budget-invalid")
      const previous = execution.listAttempts(job.runId).at(-1)
      let receipt: ProviderReceipt
      if (previous?.state === "response-received") {
        const bytes = execution.getAttemptReceipt(previous.id)
        if (!bytes) return fail("summary-receipt-missing")
        receipt = ProviderReceipt.parse(JSON.parse(new TextDecoder().decode(bytes)))
      } else {
        if (previous?.state === "dispatching") return execution.pauseUnknownProviderJob(lease())
        if (previous?.state === "outcome_unknown")
          return fail("summary-explicit-new-review-required")
        const reserved =
          previous?.state === "prepared"
            ? { kind: "prepared" as const, attempt: previous }
            : execution.reserveAttempt({
                ...lease(),
                attemptId: randomUUID(),
                preparedAt: clock().toISOString(),
              })
        if (reserved.kind === "budget-exhausted") {
          const paused = execution.getJob(job.id)
          if (!paused) throw new ProviderError("unauthorized")
          return paused
        }
        execution.markAttemptDispatching({
          ...lease(),
          attemptId: reserved.attempt.id,
          dispatchedAt: clock().toISOString(),
        })
        try {
          receipt = await new AppSummaryAdapter(this.authority, job).dispatch(request)
        } catch (error) {
          if (error instanceof ProviderError)
            return cancelled()
              ? execution.cancelClaimedJob(lease())
              : execution.pauseUnknownProviderJob(lease())
          throw error
        }
        const blocks = reviewedSourceBlocks(setup, normalization)
        const responseBody = new TextEncoder().encode(
          JSON.stringify({
            ...receipt,
            inputCoverage: inputCoverage({
              normalization,
              approved: blocks,
              sent: blocks,
              prompt: request.prompt,
            }),
          }),
        )
        if (responseBody.byteLength > APP_SUMMARY_POLICY.maxCollectedResponseBytes)
          return execution.pauseUnknownProviderJob(lease())
        execution.recordAttemptReceipt({
          ...lease(),
          attemptId: reserved.attempt.id,
          receivedAt: clock().toISOString(),
          responseBody,
          usage: receipt.usage,
        })
      }
      if (cancelled()) return execution.cancelClaimedJob(lease())
      authorizeAppSummary(this.authority, job)
      switch (receipt.kind) {
        case "error":
          return fail(receipt.code)
        case "output": {
          let value: unknown
          try {
            value = JSON.parse(receipt.text)
          } catch (error) {
            if (error instanceof SyntaxError) return fail("malformed-output")
            throw error
          }
          const parsed = AppSummaryOutput.safeParse(value)
          if (!parsed.success) return fail("malformed-output")
          return execution.completeJob({
            ...lease(),
            resultHash: contentDigest(JSON.stringify(parsed.data)),
          })
        }
        default: {
          const unreachable: never = receipt
          throw new TypeError(`Unknown summary receipt: ${unreachable}`)
        }
      }
    } catch (error) {
      if (error instanceof ProviderError) return fail(error.code)
      throw error
    }
  }
}
