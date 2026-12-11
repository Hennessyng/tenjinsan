import { useEffect, useState } from "react"
import type { z } from "zod"
import { SourceRequestError, sourceRequest } from "./client.ts"

type Load<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly value: T }
  | { readonly kind: "error"; readonly status: number }

export function useSource<T>(path: string, schema: z.ZodType<T>): Load<T> {
  const [state, setState] = useState<Load<T>>({ kind: "loading" })
  useEffect(() => {
    const controller = new AbortController()
    setState({ kind: "loading" })
    sourceRequest(path, schema, controller.signal).then(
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
  }, [path, schema])
  return state
}
