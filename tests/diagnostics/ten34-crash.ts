import { fork } from "node:child_process"
import { once } from "node:events"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect } from "vitest"
import { z } from "zod"
import type { ManagedWorkflow } from "../../apps/worker/tests/managed-workflow-fixture.ts"

function launch(flow: ManagedWorkflow) {
  const cwd = dirname(flow.options.databasePath)
  const entry = fileURLToPath(
    new URL("../../apps/worker/tests/grouped-crash.process.ts", import.meta.url),
  )
  const child = fork(entry, [JSON.stringify(flow.metadata)], {
    cwd,
    execArgv: ["--experimental-transform-types"],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    env: {
      HOME: cwd,
      TMPDIR: cwd,
      PATH: "/usr/bin:/bin",
      STUDIO_SUBSCRIPTION_CODEX_BINARY: join(cwd, "fake-app-server"),
    },
  })
  const exit = once(child, "exit")
  const timer = setTimeout(() => child.kill("SIGKILL"), 30000)
  async function step(command?: string) {
    const message = once(child, "message")
    if (command) child.send(command)
    const result = await Promise.race([message, exit])
    if (typeof result[0] !== "string") throw new Error(`Unexpected exit ${result}`)
    return result[0]
  }
  return {
    pid: child.pid,
    step,
    async stop(kill = false) {
      if (child.exitCode === null && child.signalCode === null) {
        if (kill) child.kill("SIGKILL")
        else child.send("close")
      }
      const outcome = await exit
      clearTimeout(timer)
      return outcome
    },
  }
}

export async function crashCheck(flow: ManagedWorkflow) {
  const count = (await flow.requests()).length
  const attempts = flow.storage.counts().attempts
  await flow.respond({ fixtureAction: "supported" }, { fixtureAction: "supported" })
  const owner = launch(flow),
    survivor = launch(flow)
  try {
    expect(owner.pid).not.toBe(survivor.pid)
    expect(await Promise.all([owner.step(), survivor.step()])).toEqual(["ready", "ready"])
    expect(await owner.step("hold")).toBe("completed")
    expect(await owner.stop(true)).toEqual([null, "SIGKILL"])
    expect(await flow.requests()).toHaveLength(count + 1)
    const next = await survivor.step("run")
    expect(next === "idle" ? await survivor.step("run") : next).toBe("completed")
    expect(await survivor.stop()).toEqual([0, null])
    const calls = await flow.requests()
    expect(calls).toHaveLength(count + 2)
    const ids = calls.slice(count).map((turn) => {
      const frame = turn.input[0]?.text.split("\n").findLast((line) => line.startsWith("[{"))
      const [target] = z.array(z.unknown()).parse(JSON.parse(frame ?? ""))
      return z.object({ targetId: z.string() }).parse(target).targetId
    })
    expect(new Set(ids).size).toBe(2)
    expect(flow.storage.counts().attempts).toBe(attempts + 2)
    console.info("Grouped kill and recovery", owner.pid, survivor.pid, count, count + 2)
  } finally {
    await Promise.all([owner.stop(true), survivor.stop(true)])
  }
}
