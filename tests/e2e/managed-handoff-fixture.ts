import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { subscriptionDestination } from "@reading-studio/contracts"
import { uploadHarness } from "@reading-studio/server/upload-fixture"
import { fenceLocalFixture } from "./anonymous-local.ts"
import { ten25TestCapacity } from "./ten25-test-capacity.ts"

export async function managedHandoffFixture() {
  const directory = await mkdtemp(join(tmpdir(), "ten25-managed-handoff-"))
  const control = join(directory, "control")
  await mkdir(control)
  const binary = join(directory, "synthetic-tool")
  await writeFile(
    binary,
    `#!/bin/sh\nexec "${process.execPath}" "${resolve("apps/worker/tests/question-handoff-fixture.cjs")}" kind:codex scenario:strict-schema "control:${control}" "$@"\n`,
    { mode: 0o700 },
  )
  const keys = [
    "STUDIO_SUBSCRIPTION_CODEX_BINARY",
    "STUDIO_SUBSCRIPTION_GROK_BINARY",
    "STUDIO_CODEX_BINARY",
  ] as const
  const previous = keys.map((key) => [key, process.env[key]] as const)
  for (const key of keys) process.env[key] = binary
  const restore = async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
  let harness: Awaited<ReturnType<typeof uploadHarness>> | undefined
  const capacity = ten25TestCapacity(() => {
    if (!harness) throw new TypeError("Synthetic handoff fixture not initialized")
    const installation = harness.sourceStorage.sources.getInstallation(
      harness.sourceStorage.libraryOwnerId(),
    )
    if (!installation) throw new TypeError("Missing synthetic handoff installation")
    const destination = subscriptionDestination(
      "chatgpt-subscription",
      installation,
      harness.sourceStorage.subscriptionLogin.status(installation),
    )
    if (!destination) throw new TypeError("Fake managed connection is unavailable")
    return destination
  })
  try {
    harness = await uploadHarness({
      providerAvailable: false,
      queueAnalysis: true,
      localSubscriptions: true,
      bookMapCapacity: capacity,
    })
  } catch (error) {
    await restore()
    throw error
  }
  const fixture = fenceLocalFixture({ ...harness, storage: harness.sourceStorage })
  let worker: ReturnType<typeof startWorker> | undefined
  function startWorker(setupId: string) {
    if (worker) throw new TypeError("Synthetic worker already started")
    const child = spawn(
      process.execPath,
      [
        "--experimental-transform-types",
        resolve("apps/worker/tests/ten25-managed-handoff-worker.ts"),
      ],
      {
        env: {
          PATH: process.env["PATH"],
          NODE_OPTIONS: process.env["NODE_OPTIONS"],
          HOME: directory,
          CODEX_HOME: directory,
          XDG_CONFIG_HOME: directory,
          DATABASE_PATH: join(fixture.directory, "auth.sqlite"),
          PRIVATE_DATA_ROOT: fixture.root,
          SERVER_HOST: "127.0.0.1",
          TRUST_PROXY: "0",
          TRUSTED_ORIGINS: fixture.origin,
          STUDIO_SUBSCRIPTION_CODEX_BINARY: binary,
          STUDIO_SUBSCRIPTION_GROK_BINARY: binary,
          STUDIO_CODEX_BINARY: binary,
          TEN25_SETUP_ID: setupId,
          TEN25_TEST_CAPACITY: JSON.stringify(capacity),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    const output: string[] = []
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk.toString()))
    child.stderr.on("data", (chunk: Buffer) => output.push(chunk.toString()))
    const exited = once(child, "exit")
    return {
      child,
      output,
      stop: async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM")
        await exited
      },
    }
  }
  const close = fixture.close
  fixture.close = async () => {
    try {
      await worker?.stop()
    } finally {
      try {
        await close()
      } finally {
        await restore()
      }
    }
  }
  return {
    ...fixture,
    control,
    startWorker: (setupId: string) => {
      worker = startWorker(setupId)
      return worker
    },
  }
}
