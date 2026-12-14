import { useEffect, useRef } from "react"
import { z } from "zod"
import { readLibraryContext } from "../library/client.ts"
import { commitRoomNavigation, requestDeparture } from "../library/useUnsavedEdits.ts"
import { sourceRequest } from "../source-viewer/client.ts"
import type { DiscoveryResult } from "./BookDiscovery.tsx"

type Snapshot = {
  readonly setup: string
  readonly draft: string | undefined
  readonly query: string
  readonly seed: string | undefined
  readonly result: DiscoveryResult
  readonly passage: string
  readonly top: number
  readonly origin: string
}

let pending: Snapshot | undefined
let discard: (() => void) | undefined
const Binding = z.object({ index: z.string(), study: z.string() })

export function inspectPassage(link: HTMLAnchorElement, data: Omit<Snapshot, "top" | "origin">) {
  requestDeparture(() => {
    discard?.()
    const origin = location.href
    const top = link.getBoundingClientRect().top
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const timer = window.setTimeout(() => clear(), 300_000)
    const clear = () => {
      pending = undefined
      discard = undefined
      window.clearTimeout(timer)
      controller.abort()
    }
    discard = clear
    commitRoomNavigation(new URL(link.href))
    window.addEventListener("pagehide", clear, options)
    window.addEventListener("studio-library-context", clear, options)
    window.addEventListener(
      "popstate",
      () => {
        if (location.href !== origin || pending) return clear()
        pending = { ...data, top, origin }
      },
      options,
    )
  })
}

export function useDiscoveryReturn(
  setup: string,
  draft: string | undefined,
  restore: (snapshot: Snapshot) => void,
) {
  const callback = useRef(restore)
  callback.current = restore
  const focus = useRef<Snapshot | null>(null)
  useEffect(() => {
    const snapshot = pending
    if (!snapshot) return
    if (snapshot.origin !== location.href || snapshot.setup !== setup || snapshot.draft !== draft) {
      discard?.()
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const validate = async () => {
      const revision = encodeURIComponent(snapshot.result.revision)
      const endpoint = `/api/discovery/${encodeURIComponent(setup)}?revision=${revision}&passage=${snapshot.passage}&return=1`
      const [scope, library] = await Promise.all([
        sourceRequest(endpoint, Binding, signal),
        readLibraryContext(signal),
      ])
      if (signal.aborted || pending !== snapshot) return
      discard?.()
      if (scope.index !== snapshot.result.index || scope.study !== library.selectedStudyId) return
      focus.current = snapshot
      callback.current(snapshot)
    }
    void validate().catch(() => {
      if (!signal.aborted && pending === snapshot) discard?.()
    })
    return () => controller.abort()
  }, [setup, draft])
  return (link: HTMLAnchorElement | null, id: string) => {
    const saved = focus.current
    if (!link || saved?.passage !== id) return
    focus.current = null
    for (let node = link.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true
    }
    requestAnimationFrame(() => {
      if (!link.isConnected) return
      link.focus({ preventScroll: true })
      link.scrollIntoView({ block: "center" })
      for (let node = link.parentElement; node; node = node.parentElement) {
        if (node.scrollHeight > node.clientHeight)
          node.scrollTop += link.getBoundingClientRect().top - saved.top
      }
    })
  }
}
