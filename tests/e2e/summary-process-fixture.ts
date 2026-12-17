import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { openStorage } from "@reading-studio/storage"
import { z } from "zod"
import { processSummary } from "./summary-process-documents.ts"

const Ready = z.object({
  event: z.literal("ready"),
  role: z.enum(["api", "worker"]),
  pid: z.number(),
  origin: z.url().optional(),
})
export async function summaryProcessFixture() {
  const root = await mkdtemp(join(tmpdir(), "ten30-summary-process-"))
  await Promise.all([
    mkdir(join(root, "empty-profile"), { mode: 0o700 }),
    mkdir(join(root, "private"), { mode: 0o700 }),
  ])
  await writeFile(join(root, "connection"), "connected")
  await writeFile(join(root, "activity.jsonl"), "")
  await writeFile(join(root, "requests.jsonl"), "")
  await writeFile(
    join(root, "responses.json"),
    JSON.stringify([processSummary("EPUB"), processSummary("TXT")]),
  )
  await writeFile(join(root, "cursor"), "0")
  const binary = join(root, "fake-app-server")
  const rpc = resolve(import.meta.dirname, "../../apps/worker/tests/managed-workflow-rpc.cjs")
  const args = [process.execPath, rpc, `control:${root}`]
    .map((value) => `'${value.replaceAll("'", "'\\''")}'`)
    .join(" ")
  await writeFile(binary, `#!/bin/sh\nexec ${args} "$@"\n`, { mode: 0o700 })
  const environment: NodeJS.ProcessEnv = {
    PATH: process.env["PATH"],
    HOME: root,
    CODEX_HOME: root,
    XDG_CONFIG_HOME: root,
    SUMMARY_PROCESS_ROOT: root,
    SUMMARY_STUDIO_DIST: resolve(".sisyphus/runs/TEN-30/ui-dist"),
    DATABASE_PATH: join(root, "studio.sqlite"),
    PRIVATE_DATA_ROOT: join(root, "private"),
    SERVER_HOST: "127.0.0.1",
    TRUST_PROXY: "0",
    STUDIO_SUBSCRIPTION_CODEX_BINARY: binary,
  }
  const children: ReturnType<typeof spawn>[] = []
  const generations: { readonly api: number; readonly worker: number; readonly origin: string }[] =
    []
  const stopped: {
    readonly role: "api" | "worker"
    readonly pid: number
    readonly code: 0
    readonly signal: null
  }[] = []
  let origin = ""
  async function child(role: "api" | "worker") {
    const entry = {
      api: "apps/server/src/testing/summary-process-entry.ts",
      worker: "apps/worker/tests/summary-process-entry.ts",
    }
    const processChild = spawn(
      process.execPath,
      [
        "--disable-warning=ExperimentalWarning",
        "--experimental-transform-types",
        resolve(import.meta.dirname, "../..", entry[role]),
        role,
      ],
      {
        env: { ...environment, TRUSTED_ORIGINS: origin },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    )
    children.push(processChild)
    const exited = once(processChild, "exit")
    const message = await Promise.race([
      once(processChild, "message", { signal: AbortSignal.timeout(15000) }).then(([value]) =>
        Ready.parse(value),
      ),
      exited.then(([code, signal]) => {
        throw new TypeError(`${role} exited before readiness (${code}/${signal})`)
      }),
    ])
    return {
      processChild,
      message,
      stop: async () => {
        if (processChild.exitCode === null && processChild.signalCode === null)
          processChild.kill("SIGTERM")
        const [code, signal] = await Promise.race([
          exited,
          new Promise<never>((_resolve, reject) => {
            const timeout = setTimeout(() => {
              processChild.kill("SIGKILL")
              reject(new TypeError(`Owned ${role} needed forced shutdown`))
            }, 10000)
            timeout.unref()
            void exited.then(() => clearTimeout(timeout))
          }),
        ])
        if (code !== 0 || signal !== null)
          throw new TypeError(`Owned ${role} stopped with ${code}/${signal}`)
        stopped.push({ role, pid: z.number().parse(processChild.pid), code, signal })
      },
    }
  }
  let api: Awaited<ReturnType<typeof child>> | undefined
  let worker: Awaited<ReturnType<typeof child>> | undefined
  async function start() {
    api = await child("api")
    origin = z.string().parse(api.message.origin)
    worker = await child("worker")
    generations.push({ api: api.message.pid, worker: worker.message.pid, origin })
  }
  async function stop() {
    await worker?.stop()
    worker = undefined
    await api?.stop()
    api = undefined
  }
  const lines = async (name: string) =>
    (await readFile(join(root, name), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line): unknown => JSON.parse(line))
  try {
    await start()
  } catch (error) {
    for (const item of children)
      if (item.exitCode === null && item.signalCode === null) item.kill("SIGKILL")
    await Promise.all(
      children.map((item) =>
        item.exitCode !== null || item.signalCode !== null ? Promise.resolve() : once(item, "exit"),
      ),
    )
    await rm(root, { recursive: true, force: true })
    throw error
  }
  return {
    root,
    generations,
    stopped,
    receipt(setupId: string) {
      const storage = openStorage({
        databasePath: join(root, "studio.sqlite"),
        privateDataRoot: join(root, "private"),
      })
      try {
        const job = storage.execution.getJob(`summary-${setupId}`)
        if (!job) throw new TypeError("missing-job")
        const attempts = storage.execution.listAttempts(job.runId)
        const first = attempts[0]
        if (attempts.length !== 1 || first?.state !== "response-received")
          throw new TypeError("missing-single-response")
        const bytes = storage.execution.getAttemptReceipt(first.id)
        if (!bytes) throw new TypeError("missing-receipt")
        const receipt = z
          .object({ kind: z.literal("output"), text: z.string() })
          .parse(JSON.parse(new TextDecoder().decode(bytes)))
        const value: unknown = JSON.parse(receipt.text)
        return { value, usage: first.usage, jobUsage: job.usage, state: first.state }
      } finally {
        storage.close()
      }
    },
    get origin() {
      return origin
    },
    requests: async () =>
      z
        .array(z.object({ model: z.string(), input: z.array(z.object({ text: z.string() })) }))
        .parse(await lines("requests.jsonl")),
    activity: async () =>
      z
        .array(z.object({ method: z.string(), pid: z.number() }))
        .parse(await lines("activity.jsonl")),
    counts: () => {
      const storage = openStorage({
        databasePath: join(root, "studio.sqlite"),
        privateDataRoot: join(root, "private"),
      })
      try {
        return storage.counts()
      } finally {
        storage.close()
      }
    },
    async restartDisconnected() {
      await stop()
      await writeFile(join(root, "connection"), "disconnected")
      await start()
    },
    async close() {
      try {
        await stop()
      } finally {
        for (const item of children)
          if (item.exitCode === null && item.signalCode === null) item.kill("SIGKILL")
        await rm(root, { recursive: true, force: true })
      }
    },
  }
}
