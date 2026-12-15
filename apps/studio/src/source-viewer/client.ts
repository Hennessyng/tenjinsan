import { SetupSchedulingFailure } from "@reading-studio/contracts/setup-progress"
import {
  BookEdition,
  NormalizationRevision,
  SourcePreparationFailure,
  SourceSpan,
} from "@reading-studio/contracts/source"
import { z } from "zod"

export const Library = z.strictObject({
  documents: z.array(
    z.strictObject({ edition: BookEdition, normalization: NormalizationRevision }),
  ),
  pending: z.array(z.strictObject({ id: z.string(), bytes: z.number().int().nonnegative() })),
})
export const Reader = z.strictObject({
  edition: BookEdition,
  normalization: NormalizationRevision,
  chapter: z.number().int().nonnegative(),
  span: SourceSpan.nullable(),
  continuation: SourceSpan.array().max(7).optional(),
})

export class SourceRequestError extends Error {
  constructor(
    readonly status: number,
    readonly refusal: SetupSchedulingFailure | null = null,
    readonly code: string | null = null,
  ) {
    super(`Source request failed (${status})`)
  }
}
const TransmissionRefusal = z.object({
  error: SetupSchedulingFailure,
  transmission: z.literal("not-sent"),
})
export class SourcePreparationError extends SourceRequestError {
  constructor(readonly failure: SourcePreparationFailure) {
    super(422)
  }
}

export async function sourceRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", signal })
  if (!response.ok) {
    const detail = z
      .object({ error: z.string() })
      .safeParse(await response.json().catch(() => null))
    throw new SourceRequestError(response.status, null, detail.success ? detail.data.error : null)
  }
  return schema.parse(await response.json())
}

export async function sourceCommand<T>(
  path: string,
  payload: unknown,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) {
    const body: unknown = await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null
      throw error
    })
    if (response.status === 422) {
      const failure = SourcePreparationFailure.safeParse(body)
      if (failure.success) throw new SourcePreparationError(failure.data)
    }
    const refusal = TransmissionRefusal.safeParse(body)
    const detail = z.object({ error: z.string() }).safeParse(body)
    throw new SourceRequestError(
      response.status,
      refusal.success ? refusal.data.error : null,
      detail.success ? detail.data.error : null,
    )
  }
  return schema.parse(await response.json())
}
