import { once } from "node:events"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import {
  LOCAL_CHATGPT_INFERENCE_POLICY,
  LocalSubscriptionSession,
  StudySetupRevision,
  subscriptionDestination,
  wholeBookScope,
} from "@reading-studio/contracts"
import { defaultSettings } from "@reading-studio/providers"
import type { Storage } from "@reading-studio/storage"
import type { LocalFixture } from "./local-fixture.ts"

export async function refusalWire() {
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`)
    response.writeHead(503, { "content-type": "application/json" })
    response.end(JSON.stringify({ error: "Provider calls forbidden in refusal journey" }))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new TypeError("Missing owned wire address")
  return {
    requests,
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  }
}

export async function refusalEnvironment(fixture: LocalFixture, wireURL: string) {
  const home = join(fixture.directory, "empty-home")
  await mkdir(home)
  const activity = join(fixture.directory, "forbidden-activity")
  const denied = join(fixture.directory, "deny-provider.cjs")
  await writeFile(
    denied,
    `require("node:fs").appendFileSync(${JSON.stringify(activity)}, ${JSON.stringify("provider\n")}); process.exit(97)\n`,
  )
  const binary = join(fixture.directory, "deny-provider")
  await writeFile(binary, `#!/bin/sh\nexec "${process.execPath}" "${denied}" "$@"\n`, {
    mode: 0o700,
  })
  const fence = join(fixture.directory, "network-fence.mjs")
  const allowed = [
    `http://127.0.0.1:${fixture.apiPort}`,
    `http://127.0.0.1:${fixture.studioPort}`,
    new URL(wireURL).origin,
  ]
  await writeFile(
    fence,
    `import { appendFileSync } from "node:fs"; const native = globalThis.fetch; const allowed = new Set(${JSON.stringify(allowed)}); globalThis.fetch = (input, init) => { const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url); if (!allowed.has(url.origin)) { appendFileSync(${JSON.stringify(activity)}, ${JSON.stringify("network\n")}); throw new TypeError("External endpoint forbidden"); } return native(input, init); };\n`,
  )
  const environment: NodeJS.ProcessEnv = {
    PATH: process.env["PATH"],
    HOME: home,
    XDG_CONFIG_HOME: home,
    CODEX_HOME: home,
    STUDIO_FIXTURE_ROOT: fixture.environment["STUDIO_FIXTURE_ROOT"],
    DATABASE_PATH: fixture.environment["DATABASE_PATH"],
    PRIVATE_DATA_ROOT: fixture.environment["PRIVATE_DATA_ROOT"],
    SERVER_HOST: "127.0.0.1",
    SERVER_PORT: String(fixture.apiPort),
    STUDIO_PORT: String(fixture.studioPort),
    TRUSTED_ORIGINS: `http://127.0.0.1:${fixture.apiPort}`,
    TRUST_PROXY: "0",
    NODE_OPTIONS: `--import=${pathToFileURL(fence).href}`,
    STUDIO_PROVIDER_BASE_URL: wireURL,
    OPENROUTER_API_KEY: "synthetic-wire-only",
    ANTHROPIC_API_KEY: "synthetic-wire-only",
    OPENAI_API_KEY: "synthetic-wire-only",
    XAI_API_KEY: "",
    STUDIO_CODEX_BINARY: binary,
    STUDIO_SUBSCRIPTION_CODEX_BINARY: binary,
    STUDIO_SUBSCRIPTION_GROK_BINARY: binary,
  }
  return {
    environment,
    activity: async () => {
      try {
        return (await readFile(activity, "utf8")).split("\n").filter(Boolean)
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return []
        throw error
      }
    },
  }
}

export function refusalProposals(storage: Storage, revision: string) {
  const normalization = storage.sources.getNormalization(revision)
  const study = normalization && storage.sources.listStudiesByEdition(normalization.editionId)[0]
  const scope = normalization && wholeBookScope(normalization)
  if (!normalization || !study || !scope) throw new TypeError("Missing imported synthetic book")
  const installationId =
    storage.sources.getInstallation(study.ownerId) ??
    storage.sources.createInstallation({ id: "refusal-installation", ownerId: study.ownerId })
  const legacy = storage.sources.appendSetup({
    parentRevisionId: null,
    record: StudySetupRevision.parse({
      id: "legacy-refusal",
      studyId: study.id,
      editionId: study.editionId,
      analysis: {
        editionHash: normalization.editionHash,
        normalizationRevisionId: revision,
        scope,
        provider: "openrouter",
        model: "gpt-4.1-mini",
        analysisPromptVersion: "analysis-1",
        analysisSchemaVersion: "analysis-1",
        settings: defaultSettings,
      },
      generation: { promptVersion: "1", schemaVersion: "1", settings: defaultSettings },
    }),
  })
  function capacityCandidate() {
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
        accountId: "synthetic-refusal",
        planType: "fixture",
        workspaceId: null,
      },
      models: [{ model: "study-model", label: "Synthetic proposal only" }],
    })
    const destination = subscriptionDestination("chatgpt-subscription", installationId, metadata)
    if (!destination) throw new TypeError("Missing supplied candidate destination")
    return storage.sources.appendSetup({
      parentRevisionId: legacy.id,
      record: StudySetupRevision.parse({
        ...legacy,
        id: "capacity-refusal",
        analysis: {
          ...legacy.analysis,
          scope,
          provider: "chatgpt-subscription",
          model: "study-model",
          destination,
          analysisPromptVersion: "whole-book-2",
          analysisSchemaVersion: "whole-book-2",
          processing: {
            preprocessingVersion: "packed-capacity-3",
            synthesisVersion: "maps-original-check-2",
            inferencePolicyVersion: LOCAL_CHATGPT_INFERENCE_POLICY,
            capacityId: "unverified-capacity",
          },
        },
      }),
    })
  }
  return { legacy, capacityCandidate, normalization, study }
}
