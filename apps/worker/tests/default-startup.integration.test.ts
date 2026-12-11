import { spawn } from "node:child_process"
import { once } from "node:events"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { afterEach, expect, it, vi } from "vitest"
import { runManagedProduction } from "./managed-startup-fixture.ts"
import { questionHandoffFixture } from "./question-handoff-fixture.ts"

const fixtures: Awaited<ReturnType<typeof questionHandoffFixture>>[] = []
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("ordinary worker CLI claims current consented work but refuses missing capacity before any account operation", async () => {
  const fixture = await questionHandoffFixture()
  fixtures.push(fixture)
  fixture.pipeline.prepare(fixture.setup.id, fixture.grant.id)
  const job = fixture.storage.execution.listSetupJobs(fixture.setup.id)[0]
  if (!job) throw new TypeError("Missing current queued map")
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    STUDIO_SYNTHETIC_TEST_MODE: "disabled",
    DATABASE_PATH: fixture.flow.options.databasePath,
    PRIVATE_DATA_ROOT: fixture.flow.options.privateDataRoot,
    SERVER_HOST: "127.0.0.1",
    TRUST_PROXY: "0",
    TRUSTED_ORIGINS: "http://127.0.0.1:8787",
    OPENAI_API_KEY: "",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
  }
  delete env["STUDIO_LIVE_STUDY_TARGET"]
  delete env["STUDIO_PROVIDER_BASE_URL"]
  delete env["STUDIO_MATRIX_RENDER_FAILURE"]
  const worker = spawn(
    process.execPath,
    ["--experimental-transform-types", fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  let stderr = ""
  worker.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  try {
    await Promise.race([
      once(worker.stdout, "data"),
      delay(5000).then(() => {
        throw new TypeError("Worker did not start")
      }),
    ])
    await vi.waitFor(
      () =>
        expect(fixture.storage.execution.getJob(job.id), stderr).toMatchObject({
          state: "failed",
          error: { code: "capacity-unknown", retryable: false },
        }),
      { timeout: 5000 },
    )
    expect(fixture.storage.execution.getJob(job.id)).not.toHaveProperty("lease")
    expect(fixture.storage.counts().attempts).toBe(0)
    expect(await fixture.flow.requests()).toHaveLength(0)
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) {
      const exited = once(worker, "exit")
      worker.kill("SIGTERM")
      await exited
    }
  }
})

it("normal process entry uses an explicit synthetic certificate to finish the managed semantic-gated handoff", async () => {
  const fixture = await questionHandoffFixture()
  fixtures.push(fixture)
  await runManagedProduction(fixture.flow, { processEntry: true, capacity: fixture.flow.capacity })
  expect(
    fixture.storage.interviews.latest(fixture.setup.studyId)?.steps[0]?.question.options,
  ).toHaveLength(2)
  expect(await fixture.flow.requests()).toHaveLength(7)
  expect(fixture.flow.network).not.toHaveBeenCalled()
})
