import { once } from "node:events"
import { Worker } from "node:worker_threads"
import { expect, it } from "vitest"
import { z } from "zod"

async function preview(workerData: string) {
  const worker = new Worker(new URL("./ten33-pixels.worker.ts", import.meta.url), {
    execArgv: ["--experimental-transform-types"],
    workerData,
  })
  try {
    const [reply] = await once(worker, "message", { signal: AbortSignal.timeout(2000) })
    return z
      .strictObject({
        rows: z.array(z.string().regex(/^[.#]{8}$/u)).length(8),
        accepted: z.literal(false),
        dispatch: z.literal(false),
      })
      .nullable()
      .parse(reply)
  } finally {
    await worker.terminate()
  }
}

it("checks a fixed synthetic PNG and returns only its bounded monochrome preview", async () => {
  const result = await preview("checker")
  const half = ["##..##..", "##..##..", "..##..##", "..##..##"]
  expect(result?.rows).toEqual([...half, ...half])
})

it.each(["bad-filter", "oversized", "changed", "external", "unknown"])(
  "refuses %s without returning a partial preview",
  async (scenario) => {
    expect(await preview(scenario)).toBeNull()
  },
)
