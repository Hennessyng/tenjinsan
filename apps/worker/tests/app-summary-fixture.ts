import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { LocalSubscriptionSession, NormalizationRevision } from "@reading-studio/contracts"
import { createProductionApplication } from "@reading-studio/server/production-app"
import { openStorage } from "@reading-studio/storage"
import { completeGraphFixtures } from "@reading-studio/storage/test-support"
import { vi } from "vitest"
import { z } from "zod"
import { advanceProductionStage, recoverQuestionHandoffs } from "../src/production-handoffs.ts"
import { resolveProductionStage } from "../src/production-stage.ts"
import { WorkerRuntime } from "../src/runtime.ts"
import { attachManagedSession } from "./managed-session-fixture.ts"

export const summaryOutput = {
  summary: "The synthetic text argues for testing a claim against its exceptions.",
  keyIdeas: ["Check the evidence before accepting a claim."],
  qualifications: ["An exception can narrow the claim rather than refute it."],
  coverage: "Both synthetic passages are represented; no external sources were used.",
}

export async function appSummaryFixture(document?: NormalizationRevision) {
  const directory = await mkdtemp(join(tmpdir(), "ten30-app-summary-"))
  const control = join(directory, "control")
  const home = join(directory, "empty-owned-profile")
  await mkdir(control)
  await mkdir(home)
  await writeFile(join(control, "requests.jsonl"), "")
  const binary = join(directory, "fake-app-server")
  await writeFile(
    binary,
    `#!/bin/sh\nexec "${process.execPath}" "${resolve("apps/worker/tests/managed-workflow-rpc.cjs")}" "control:${control}" "$@"\n`,
    { mode: 0o700 },
  )
  vi.stubEnv("STUDIO_SUBSCRIPTION_CODEX_BINARY", binary)
  const network = vi.fn(() => {
    throw new TypeError("External network forbidden")
  })
  vi.stubGlobal("fetch", network)
  const options = {
    databasePath: join(directory, "studio.sqlite"),
    privateDataRoot: join(directory, "private"),
  }
  let storage = openStorage(options)
  const graph = completeGraphFixtures("openrouter")
  const ownerId = storage.libraryOwnerId()
  const installationId = storage.sources.createInstallation({
    id: "summary-installation",
    ownerId,
  })
  const normalization = NormalizationRevision.parse(document ?? graph.normalization)
  storage.sources.persistDocument({ edition: graph.edition, normalization })
  storage.sources.createStudy({ id: graph.setup.studyId, ownerId, editionId: graph.edition.id })
  const metadata = LocalSubscriptionSession.parse({
    status: "connected",
    generation: "00000000-0000-4000-8000-000000000001",
    connectionRevision: 0,
    billingRoute: "subscription-provider-managed",
    authUrl: null,
    expiresAt: null,
    catalog: "checked",
    account: {
      email: null,
      accountId: "synthetic-summary",
      planType: "fixture",
      workspaceId: null,
    },
    models: [{ model: "study-model", label: "Synthetic managed model" }],
  })
  const session = attachManagedSession(storage, { home, metadata })
  const origin = "http://127.0.0.1:8787"
  function application() {
    return createProductionApplication({
      storage,
      privateRoot: options.privateDataRoot,
      config: {
        databasePath: options.databasePath,
        host: "127.0.0.1",
        port: 8787,
        trustedOrigins: [origin],
        trustProxy: false,
      },
    })
  }
  let app = application()
  const stop = new AbortController()
  const pending = new Set<Promise<unknown>>()
  const post = (path: string, body: unknown) =>
    app.request(`${origin}${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  return {
    get storage() {
      return storage
    },
    metadata,
    session,
    network,
    normalization,
    studyId: graph.setup.studyId,
    post,
    get: (path: string) => app.request(`${origin}${path}`),
    async draft() {
      const response = await post(`/api/summaries/${normalization.id}`, {
        studyId: graph.setup.studyId,
        model: "study-model",
      })
      const text = await response.text()
      const body: unknown = response.headers.get("content-type")?.includes("application/json")
        ? JSON.parse(text)
        : text
      return { response, body }
    },
    run(output: unknown = summaryOutput) {
      const operation = (async () => {
        await writeFile(join(control, "responses.json"), JSON.stringify([output]))
        await writeFile(join(control, "cursor"), "0")
        const authority = {
          storage,
          ownerId,
          installationId,
          localSubscriptions: true,
          clock: () => new Date(),
        }
        const worker = new WorkerRuntime({
          storage,
          signal: stop.signal,
          clock: authority.clock,
          leaseDurationMs: 120000,
          tokenFactory: randomUUID,
          attemptIdFactory: () => randomUUID(),
          resolveStage: (job) => resolveProductionStage(authority, job),
        })
        const result = await worker.runNext()
        if (result.kind === "provider") advanceProductionStage(storage, result.job, authority)
        return result
      })()
      pending.add(operation)
      void operation.then(
        () => pending.delete(operation),
        () => pending.delete(operation),
      )
      return operation
    },
    async requests() {
      return z
        .array(z.object({ model: z.string(), input: z.array(z.object({ text: z.string() })) }))
        .parse(
          (await readFile(join(control, "requests.jsonl"), "utf8"))
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line)),
        )
    },
    async reopen() {
      await session.close()
      storage.close()
      storage = openStorage(options)
      app = application()
      recoverQuestionHandoffs(storage, true)
    },
    async close() {
      stop.abort()
      await session.close()
      await Promise.allSettled([...pending])
      storage.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}
