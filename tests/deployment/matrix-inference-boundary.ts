import { expect } from "@playwright/test"
import { assertNever } from "@reading-studio/contracts"
import { z } from "zod"
import type { MatrixDeployment } from "./matrix-driver.ts"
import { recordCase } from "./matrix-evidence.ts"

export type MatrixProvider = "openrouter" | "anthropic" | "chatgpt-subscription"
export type MatrixResponse = {
  readonly status: () => number
  readonly json: () => Promise<unknown>
}
export type MatrixCreateSetup = (provider: MatrixProvider) => Promise<string>
export function matrixModel(provider: MatrixProvider): string {
  switch (provider) {
    case "chatgpt-subscription":
      return "study-model"
    case "openrouter":
      return "gpt-4.1-mini"
    case "anthropic":
      return "claude-sonnet-4-6"
    default:
      return assertNever(provider)
  }
}
export type MatrixCaseSurface = Pick<
  MatrixDeployment,
  "origin" | "snapshot" | "fault" | "wireCount"
> & {
  readonly inferenceProvider?: "chatgpt-subscription"
  readonly page: { readonly request: { readonly get: (url: string) => Promise<MatrixResponse> } }
}

const Refusal = z.object({
  error: z.enum([
    "Unsupported model",
    "Invalid setup choices",
    "subscription-unverified",
    "local-only",
    "route-re-review-required",
    "scope-limit",
  ]),
})
export class MatrixInferenceBlocked extends Error {
  override readonly name = "MatrixInferenceBlocked"
  constructor(
    readonly status: number,
    readonly refusal: string,
    readonly setupId?: string,
  ) {
    super(`Synthetic inference blocked: HTTP ${status}, ${refusal}`)
  }
}
export async function matrixSetupId(response: MatrixResponse): Promise<string> {
  const body: unknown = await response.json()
  if (response.status() === 201) return z.object({ setupId: z.string() }).parse(body).setupId
  if (![400, 403, 409, 422].includes(response.status()))
    throw new TypeError(`Unexpected Setup HTTP ${response.status()}`)
  throw new MatrixInferenceBlocked(response.status(), Refusal.parse(body).error)
}
export async function matrixSend(response: MatrixResponse, setupId: string): Promise<void> {
  const body: unknown = await response.json()
  if (response.status() === 200) {
    const saved = z
      .object({
        reviewRequired: z.boolean().optional(),
        schedulingFailure: z.string().nullable().optional(),
      })
      .parse(body)
    if (!saved.reviewRequired && !saved.schedulingFailure) {
      z.object({ decision: z.literal("send"), grantId: z.string() }).parse(body)
      return
    }
    const refusal = saved.reviewRequired ? "route-re-review-required" : saved.schedulingFailure
    const policy = z
      .enum([
        "route-re-review-required",
        "local-only",
        "capacity-unknown",
        "capacity-limit",
        "attempt-budget-limit",
        "unsupported-model",
        "subscription-unverified",
        "subscription-connection-changed",
      ])
      .safeParse(refusal)
    if (!policy.success) throw new TypeError("Unexpected Send scheduling failure")
    throw new MatrixInferenceBlocked(response.status(), policy.data, setupId)
  }
  if (![400, 403, 409, 422].includes(response.status()))
    throw new TypeError(`Unexpected Send HTTP ${response.status()}`)
  throw new MatrixInferenceBlocked(response.status(), Refusal.parse(body).error, setupId)
}

export async function blockedMatrixCase(input: {
  readonly deployment: MatrixCaseSurface
  readonly before: Awaited<ReturnType<MatrixDeployment["snapshot"]>>
  readonly calls: number
  readonly error: MatrixInferenceBlocked
  readonly name: string
}) {
  const { deployment, before, calls, error, name } = input
  expect((await deployment.snapshot()).counts).toEqual(before.counts)
  expect(await deployment.wireCount()).toBe(calls)
  const publicJobs = await deployment.page.request.get(`${deployment.origin}/api/study-jobs`)
  expect(publicJobs.status()).toBe(200)
  const publicState = z
    .object({ jobs: z.array(z.object({ id: z.string(), state: z.string() })) })
    .parse(await publicJobs.json())
  if (before.counts.jobs === 0) expect(publicState.jobs).toEqual([])
  return recordCase(
    deployment,
    { name, http: error.status, job: "blocked", attempts: [], blocked: error.refusal },
    error.setupId,
  )
}
