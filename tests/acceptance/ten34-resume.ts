import { verificationRoomAssessment } from "@reading-studio/generation"
import { openStorage } from "@reading-studio/storage"
import { expect } from "vitest"
import {
  advanceProductionStage,
  recoverQuestionHandoffs,
} from "../../apps/worker/src/production-handoffs.ts"
import { closeBookRoute } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { wholeBookWorker } from "../../apps/worker/tests/whole-book-fixture.ts"
import { type importBook, inventory, type RulesAdapter } from "./ten28-book.ts"

export function checkDenseWindows(
  execution: Parameters<typeof verificationRoomAssessment>[0],
  windows: readonly Parameters<typeof verificationRoomAssessment>[1]["originals"][],
) {
  const sizes = windows.map((originals, i) => {
    const groupId = execution.setup.analysis.processing?.plan?.[i]?.groupId
    if (!groupId) throw new TypeError("Missing group")
    const { fits, measurements } = verificationRoomAssessment(execution, { originals, groupId })
    expect(fits).toBe(true)
    expect(measurements?.outputBytes).toBeLessThanOrEqual(
      execution.setup.analysis.settings.maxOutputTokens,
    )
    return {
      ranges: originals.length,
      output: measurements?.outputBytes,
      omission: measurements?.representativeMap.bytes,
      batch: measurements?.representativeFindings.bytes,
    }
  })
  console.info("Grouped verification bytes", sizes)
}

export async function resumeReading(
  fixture: Awaited<ReturnType<typeof importBook>>,
  adapter: RulesAdapter & { readonly control: string },
  input: {
    readonly capacity: NonNullable<Parameters<typeof wholeBookWorker>[2]>
    readonly setupId: string
    readonly grantId: string
  },
) {
  const { databasePath, privateDataRoot } = fixture
  const { capacity, setupId } = input
  for (const boundary of ["last-map", "synthesis"]) {
    const storage = openStorage({ databasePath, privateDataRoot })
    try {
      const { worker, pipeline } = wholeBookWorker({ ...fixture, storage }, adapter, capacity)
      recoverQuestionHandoffs(storage, true, capacity)
      const counts = storage.counts()
      recoverQuestionHandoffs(storage, true, capacity)
      expect(storage.counts()).toEqual(counts)
      if (boundary === "last-map") {
        const last = await worker.runNext()
        if (adapter.control !== "missing") {
          expect(last.kind).toBe("provider")
          expect(adapter.mapped.map((p) => p.text)).toEqual(inventory)
        } else expect(last.kind).toBe("idle")
        expect(adapter.synthesisParts).toEqual([])
        continue
      }
      const mapped = adapter.mapped.slice()
      for (let i = 0; i < 32; i++) {
        const jobs = storage.execution.listSetupJobs(setupId)
        if (jobs.some((j) => j.stage === "questions")) break
        const result = await worker.runNext()
        if (result.kind === "idle") break
        if (result.kind === "provider")
          advanceProductionStage(storage, result.job, { localSubscriptions: true, capacity })
      }
      const completed = adapter.requests.length
      const settled = storage.counts()
      recoverQuestionHandoffs(storage, true, capacity)
      expect(storage.counts()).toEqual(settled)
      if (adapter.control !== "none") expect((await worker.runNext()).kind).toBe("idle")
      expect(adapter.requests).toHaveLength(completed)
      expect(adapter.mapped).toEqual(mapped)
      return pipeline.prepare(setupId, input.grantId)
    } finally {
      await closeBookRoute(storage)
      storage.close()
    }
  }
  throw new TypeError("Missing synthesis boundary")
}
