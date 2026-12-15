import { useEffect, useState } from "react"
import type { z } from "zod"
import { SourceRequestError, sourceCommand, sourceRequest } from "./client.ts"

type Load<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly value: T }
  | { readonly kind: "error"; readonly status: number }

export function useSource<T>(
  path: string,
  schema: z.ZodType<T>,
  occurrence?: number,
  expected?: string,
): Load<T> {
  const [state, setState] = useState<Load<T>>({ kind: "loading" })
  useEffect(() => {
    const controller = new AbortController()
    setState({ kind: "loading" })
    const request =
      occurrence === undefined
        ? sourceRequest(path, schema, controller.signal)
        : sourceCommand(
            path,
            { action: "caption", order: occurrence, expected },
            schema,
            controller.signal,
          )
    request.then(
      (value) => {
        if (!controller.signal.aborted) setState({ kind: "ready", value })
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setState({
          kind: "error",
          status: error instanceof SourceRequestError ? error.status : 500,
        })
      },
    )
    return () => controller.abort()
  }, [path, schema, occurrence, expected])
  return state
}
