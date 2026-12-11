import type { StructuredStage } from "@reading-studio/providers"
import { LiveStudyGuardError, type Storage } from "@reading-studio/storage"

export function watchLiveStudy(storage: Storage, outerSignal: AbortSignal | undefined) {
  const controller = storage.liveStudyGuard.target ? new AbortController() : undefined
  let failure: Error | undefined
  const timer = controller
    ? setInterval(() => {
        try {
          storage.liveStudyGuard.used()
        } catch (error) {
          controller.abort()
          if (error instanceof Error) failure = error
          else throw new LiveStudyGuardError("counter-unknown")
        }
      }, 100)
    : undefined
  timer?.unref()
  return {
    request(stage: StructuredStage): StructuredStage {
      if (!controller) return outerSignal ? { ...stage, signal: outerSignal } : stage
      const signals = [outerSignal, stage.signal, controller.signal].filter(
        (signal): signal is AbortSignal => signal !== undefined,
      )
      return { ...stage, signal: AbortSignal.any(signals) }
    },
    check(): void {
      if (failure) throw failure
    },
    close(): void {
      if (timer) clearInterval(timer)
    },
  }
}
