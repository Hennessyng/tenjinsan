import type { CatalogKey } from "@reading-studio/contracts/i18n"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { captureEditSave } from "../library/useUnsavedEdits.ts"
import { sourceCommand, sourceRequest } from "../source-viewer/client.ts"
import { SummaryView, summaryErrorKey } from "./client.ts"

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly value: SummaryView }
export function useSummaryActions(endpoint: string) {
  const [state, setState] = useState<Load>({ kind: "loading" })
  const [activity, setActivity] = useState<"refresh" | "send" | "cancel" | null>(null)
  const [message, setMessage] = useState<CatalogKey | null>(null)
  const [reset, setReset] = useState(0)
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    sourceRequest(endpoint, SummaryView, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ kind: "ready", value })
      },
      () => {
        if (!controller.signal.aborted) setState({ kind: "error" })
      },
    )
    return () => {
      controller.abort()
      active.current?.abort()
    }
  }, [endpoint])
  async function act(action: "refresh" | "send" | "cancel", payload?: unknown) {
    if (active.current || state.kind !== "ready") return
    const controller = new AbortController()
    active.current = controller
    const savedEdits = captureEditSave()
    setActivity(action)
    setMessage(null)
    try {
      let value: SummaryView
      switch (action) {
        case "refresh":
          value = await sourceRequest(endpoint, SummaryView, controller.signal)
          break
        case "send":
          value = await sourceCommand(endpoint, payload, SummaryView, controller.signal)
          break
        case "cancel": {
          const job = state.value.job
          if (!job) return
          const resolution = job.state === "paused" && job.reason === "outcome_unknown"
          const confirmation = {
            expectedSetupRevisionId: state.value.setupId,
            choice: "stop-approved",
            confirmation: "stop-approved",
            reason:
              "Reader explicitly stopped this summary and acknowledged uncertain remote usage.",
          }
          await sourceCommand(
            `/api/study-jobs/${encodeURIComponent(job.id)}/${resolution ? "resolve" : "cancel"}`,
            resolution || job.state === "running"
              ? confirmation
              : { expectedSetupRevisionId: state.value.setupId },
            z.object({ id: z.string(), state: z.string() }),
            controller.signal,
          )
          value = await sourceRequest(endpoint, SummaryView, controller.signal)
          break
        }
        default: {
          const unreachable: never = action
          throw new TypeError(unreachable)
        }
      }
      if (!controller.signal.aborted) {
        setState({ kind: "ready", value })
        savedEdits()
      }
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof Error)) throw error
      if (action !== "refresh") {
        try {
          const persisted = await sourceRequest(endpoint, SummaryView, controller.signal)
          setState({ kind: "ready", value: persisted })
          if (
            (action === "send" && persisted.job) ||
            (action === "cancel" &&
              (persisted.job?.state === "cancelled" || persisted.job?.cancellationRequested))
          ) {
            savedEdits()
            return
          }
        } catch (readError) {
          if (!(readError instanceof Error)) throw readError
        }
      }
      if (controller.signal.aborted) return
      setMessage(summaryErrorKey(error))
      setReset((value) => value + 1)
    } finally {
      if (active.current === controller) active.current = null
      if (!controller.signal.aborted) setActivity(null)
    }
  }
  return { state, busy: activity !== null, activity, message, reset, act }
}
