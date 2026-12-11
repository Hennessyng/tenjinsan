import { analysisCacheKey } from "@reading-studio/contracts"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { openStorage } from "@reading-studio/storage"
import { z } from "zod"
import { LocalLauncher, makeLocalFixture, removeLocalFixture } from "./local-fixture.ts"
import { refusalEnvironment, refusalProposals, refusalWire } from "./production-refusal-fixture.ts"

if (process.env["STUDIO_COMPOSE_TEST_MODE"] === "enabled")
  throw new TypeError(
    "Hosted inference is unavailable; this is a local refusal journey, not a Compose publication journey",
  )
const fixture = await makeLocalFixture(false)
const wire = await refusalWire()
const fenced = await refusalEnvironment(fixture, wire.baseURL)
const launcher = new LocalLauncher(fenced.environment)
try {
  const ready = await launcher.ready()
  const origin = ready.apiUrl
  const nativeFetch = globalThis.fetch
  const request = (path: string, init?: RequestInit) => {
    const url = new URL(path, origin)
    if (url.origin !== origin) throw new TypeError("Only the owned normal API is allowed")
    return nativeFetch(url, init)
  }
  const post = (path: string, data: unknown) =>
    request(path, {
      method: "POST",
      redirect: "manual",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(data),
    })
  const entrance = await request("/", { redirect: "manual" })
  if (entrance.status !== 200 || entrance.headers.get("set-cookie") !== null)
    throw new TypeError("Anonymous local library failed")
  const upload = await request("/api/imports/upload", {
    method: "POST",
    headers: { origin, "content-type": "application/epub+zip" },
    body: zipFixture(epubEntries),
  })
  if (upload.status !== 202) throw new TypeError(`Synthetic intake HTTP ${upload.status}`)
  const revision = z
    .object({ normalizationRevisionId: z.string().min(1) })
    .parse(await upload.json()).normalizationRevisionId
  const source = await request(`/sources/${revision}`)
  if (source.status !== 200) throw new TypeError("Imported source is not locally readable")
  const storage = openStorage({
    databasePath: z.string().parse(fenced.environment["DATABASE_PATH"]),
    privateDataRoot: z.string().parse(fenced.environment["PRIVATE_DATA_ROOT"]),
  })
  try {
    const before = storage.counts()
    const legacyDrafts = []
    for (const provider of ["openrouter", "anthropic"] as const) {
      const response = await post(`/api/study-setup/${revision}`, {
        provider,
        model: provider === "openrouter" ? "gpt-4.1-mini" : "claude-sonnet-4-6",
      })
      const body = z.object({ error: z.literal("Unsupported model") }).parse(await response.json())
      if (response.status !== 400) throw new TypeError(`Legacy ${provider} was not refused`)
      legacyDrafts.push({ provider, http: response.status, error: body.error })
    }
    if (JSON.stringify(storage.counts()) !== JSON.stringify(before))
      throw new TypeError("Refused draft changed stored state")
    const proposals = refusalProposals(storage, revision)
    const legacyBefore = storage.sources.getSetup(proposals.legacy.id)
    const denied = await post(`/api/study-setup/${revision}/${proposals.legacy.id}`, {
      decision: "send",
    })
    const legacyBody = z
      .object({
        error: z.literal("route-re-review-required"),
        transmission: z.literal("not-sent"),
        reviewUrl: z.string(),
      })
      .parse(await denied.json())
    if (
      denied.status !== 409 ||
      JSON.stringify(storage.sources.getSetup(proposals.legacy.id)) !== JSON.stringify(legacyBefore)
    )
      throw new TypeError("Legacy Send was not read-only/refused")
    const candidate = proposals.capacityCandidate()
    const refused = await post(`/api/study-setup/${revision}/${candidate.id}`, { decision: "send" })
    const capacity = z
      .object({
        error: z.literal("scope-limit"),
        coverage: z.object({
          reason: z.literal("capacity-unknown"),
          transmission: z.literal("not-sent"),
          unsentRanges: z.array(
            z.object({
              resourcePath: z.string(),
              blockId: z.string(),
              start: z.number(),
              end: z.number(),
            }),
          ),
        }),
      })
      .parse(await refused.json())
    if (refused.status !== 422) throw new TypeError("Unverified capacity admitted Send")
    const expected = proposals.normalization.resources.flatMap((resource) =>
      resource.status === "included"
        ? resource.blocks
            .filter((block) => block.text.length > 0)
            .map((block) => ({
              resourcePath: resource.path,
              blockId: block.id,
              start: 0,
              end: block.text.length,
            }))
        : [],
    )
    if (JSON.stringify(capacity.coverage.unsentRanges) !== JSON.stringify(expected))
      throw new TypeError("Unsent range inventory differs from full extracted text")
    const counts = storage.counts()
    if (
      counts.grants !== 0 ||
      counts.jobs !== 0 ||
      counts.attempts !== 0 ||
      counts.lessons !== 0 ||
      counts.publications !== 0
    )
      throw new TypeError("Refused work created processing state")
    if (
      storage.workflow.findSuccessfulAnalysis(analysisCacheKey(candidate.analysis)) ||
      storage.interviews.latest(proposals.study.id)
    )
      throw new TypeError("Refused work falsely exposed successful output")
    const jobs = await request("/api/study-jobs")
    const publicJobs = z.object({ jobs: z.array(z.unknown()) }).parse(await jobs.json())
    if (jobs.status !== 200 || publicJobs.jobs.length !== 0)
      throw new TypeError("Public status falsely reports work")
    if (wire.requests.length !== 0 || (await fenced.activity()).length !== 0)
      throw new TypeError("Unexpected provider/network/account operation")
    await launcher.stop(ready.launcherPid)
    if (wire.requests.length !== 0 || (await fenced.activity()).length !== 0)
      throw new TypeError("Shutdown triggered forbidden activity")
    process.stdout.write(
      `${JSON.stringify({ mode: "normal", outcome: "blocked", intake: upload.status, library: entrance.status, localSource: source.status, normalWorker: ready.children.worker > 0, legacyDrafts, legacySend: { http: denied.status, ...legacyBody }, capacitySend: { http: refused.status, ...capacity }, grant: null, analysis: "not-started", questionBank: null, publication: null, artifactBytes: { html: 0, pdf: 0 }, providerWireCalls: wire.requests.length, providerRequestBytes: [], forbiddenOperations: (await fenced.activity()).length, jobs: counts.jobs, attempts: counts.attempts, grants: counts.grants, edition: counts.editions })}\n`,
    )
  } finally {
    storage.close()
  }
} finally {
  launcher.forceStop()
  await wire.close()
  await removeLocalFixture(fixture)
}
