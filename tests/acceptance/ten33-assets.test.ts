import { createHash } from "node:crypto"
import { createApp } from "@reading-studio/server/app"
import { captureLibrary, deleteLibraryItem, openStorage } from "@reading-studio/storage"
import { expect, it, vi } from "vitest"
import { z } from "zod"
import { bookFixtureCapacity } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { WholeBookAdapter, wholeBookWorker } from "../../apps/worker/tests/whole-book-fixture.ts"
import { recoveryReview } from "../../packages/contracts/src/recovery-review.ts"
import { epubEntries, zipFixture } from "../../packages/ingestion/tests/fixtures.ts"
import { restoreLibrary } from "../../packages/storage/src/backup.ts"
import { cleanupLibraries, library } from "../../packages/storage/tests/backup-fixture.ts"
import { extract } from "./ten29/corpus-support.ts"
import { persistedSource } from "./ten29/persisted-source.ts"

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)

async function recoveryFixture() {
  const bytes = illustrated('<img src="i.png"/><img src="i.png"/>')
  const book = await persistedSource(bytes, await extract(bytes, "epub"))
  const origin = "http://127.0.0.1:8787"
  const application = (serverHost: string) =>
    createApp({
      serverHost,
      reviewStorage: book.storage,
      sources: book.storage.sources,
      libraryOwnerId: "owner-1",
      bookMapCapacity: bookFixtureCapacity,
      security: {
        trustedOrigins: [origin],
        trustProxy: false,
        apiBodyBytes: 8192,
        loginBodyBytes: 4096,
        loginRateLimit: { attempts: 5, windowMs: 60000 },
        uploadBodyBytes: 8192,
      },
    })
  const app = application("127.0.0.1")
  const path = `${origin}/api/study-setup/${book.normalization.id}/${book.setup.id}`
  const post = (body: unknown, url = `${path}/recovery`) =>
    app.request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  return { book, path, post, app, application }
}

it("protects an unknown attempt across editions with the same source hash", async () => {
  const { book, post } = await recoveryFixture()
  try {
    const adapter = new WholeBookAdapter()
    const dispatch = adapter.dispatch.bind(adapter)
    vi.spyOn(adapter, "dispatch").mockImplementation(async (request) => {
      const receipt = await dispatch(request)
      if (receipt.kind !== "output") throw new TypeError("Missing synthetic map")
      return { ...receipt, text: '{"fixtureTransport":"incomplete"}' }
    })
    const { pipeline, worker } = wholeBookWorker(book, adapter)
    pipeline.prepare(book.setup.id, "grant-whole")
    await worker.runNext()
    const { execution, sources } = book.storage
    const jobs = execution.listSetupJobs(book.setup.id)
    const job = jobs.find((item) => item.state === "paused" && item.reason === "outcome_unknown")
    if (!job) throw new TypeError("Missing uncertain fixture job")
    expect(execution.listAttempts(job.runId)).toMatchObject([
      { state: "outcome_unknown", resolution: "awaiting-owner" },
    ])
    const save = { action: "note", order: 1, expected: book.normalization.id, text: "Check" }
    expect((await post(save)).status).toBe(409)
    const editionId = "same-source-copy"
    const studyId = "copy-study"
    const { normalization } = sources.persistDocument({
      edition: { ...book.edition, id: editionId },
      normalization: { ...book.normalization, id: "copy-revision", editionId },
    })
    sources.createStudy({ id: studyId, ownerId: "owner-1", editionId })
    const sibling = sources.appendSetup({
      parentRevisionId: null,
      record: {
        ...book.setup,
        id: "copy-setup",
        editionId,
        studyId,
        analysis: { ...book.setup.analysis, normalizationRevisionId: normalization.id },
      },
    })
    const change = { ...save, expected: normalization.id }
    expect(book.storage.knowledge.local("owner-1", sibling.id, change) === null).toBe(true)
    expect(book.storage.knowledge.status("owner-1", sibling.id)?.busy).toBe(true)
    expect(sources.getGrant("grant-whole")?.kind).toBe("active")
    expect(book.storage.knowledge.read("owner-1", book.setup.id)).toEqual([])
  } finally {
    await book.close()
  }
})

it("gives a hosted owner a local exit instruction but no recovery write authority", async () => {
  const { book, post, application, path } = await recoveryFixture()
  try {
    const save = { action: "note", order: 1, expected: book.normalization.id, text: "Check" }
    expect((await post(save)).status).toBe(200)
    const hosted = application("0.0.0.0")
    const response = await hosted.request(path)
    expect(await response.json()).toEqual({ error: "recovery-local-required" })
    expect(response.status).toBe(409)
    const denied = await hosted.request(`${path}/recovery`, {
      method: "POST",
      headers: { origin: new URL(path).origin, "content-type": "application/json" },
      body: JSON.stringify(save),
    })
    expect(denied.status).toBe(403)
  } finally {
    await book.close()
  }
})

it.each(["resolve", "abandon"])("keeps two local assets editable before %s", async (action) => {
  const { book, path, post, app } = await recoveryFixture()
  try {
    const save = { action: "note", order: 1, text: "Check units", expected: book.normalization.id }
    const response = await post(save)
    expect(response.status).toBe(200)
    const state = z.object({ revision: z.string() })
    const first = state.parse(await response.json())
    const read = await app.request(path)
    expect(await read.json()).toMatchObject({
      recovery: { state: "paused", hadGrant: true, accepted: false },
    })
    for (const decision of ["send", "resume"])
      expect((await post({ decision }, path)).status).toBe(409)
    expect((await post(save)).status).toBe(409)
    const next = await post({ ...save, expected: first.revision, order: 2, text: "Check label" })
    const second = state.parse(await next.json())
    const revised = await post({ ...save, expected: second.revision, text: "Unclear" })
    const third = state.parse(await revised.json())
    const closed = await post({ action, expected: third.revision })
    const end = state.parse(await closed.json())
    expect(book.storage.sources.getNormalization(end.revision)).toMatchObject({
      coverage: "partial",
    })
    expect(book.storage.fullBookConsent.isCurrentSource(book.setup.editionId, end.revision)).toBe(
      true,
    )
    expect((await post({ decision: "send" }, path)).status).toBe(409)
    expect(book.storage.sources.listActiveGrants()).toEqual([])
    expect(book.storage.counts()).toMatchObject({ grants: 1, jobs: 0, attempts: 0 })
    const destination = library("new-owner")
    const paths = { databasePath: book.databasePath, privateDataRoot: book.privateDataRoot }
    restoreLibrary(destination, captureLibrary(paths))
    const reopened = openStorage(destination)
    try {
      expect(reopened.knowledge.status("new-owner", book.setup.id)).toMatchObject({
        revision: end.revision,
        state: "superseded",
        accepted: false,
        assets: [{ text: "Unclear" }, { text: "Check label" }],
      })
      expect(reopened.sources.listActiveGrants()).toEqual([])
      deleteLibraryItem(destination, { kind: "source", id: book.setup.editionId })
      expect(captureLibrary(destination).toString()).not.toContain("Check label")
    } finally {
      reopened.close()
      cleanupLibraries()
    }
  } finally {
    await book.close()
  }
})

it("requires an in-flight worker to acknowledge cancellation before changing source", async () => {
  const { book, post } = await recoveryFixture()
  try {
    const { pipeline } = wholeBookWorker(book, new WholeBookAdapter())
    pipeline.prepare(book.setup.id, "grant-whole")
    const { execution } = book.storage
    const job = execution.claimNextJob({
      token: "synthetic-worker",
      now: "2026-09-21T00:00:00.000Z",
      expiresAt: "2026-09-21T00:00:10.000Z",
    })
    if (job?.state !== "running") throw new TypeError("Missing active worker")
    const save = { action: "note", order: 1, text: "Check units", expected: book.normalization.id }
    expect((await post(save)).status).toBe(409)
    execution.requestCancellation({ jobId: job.id })
    expect((await post(save)).status).toBe(409)
    const lease = {
      jobId: job.id,
      token: job.lease.token,
      fence: job.lease.fence,
      now: "2026-09-21T00:00:01.000Z",
    }
    execution.cancelClaimedJob(lease)
    expect((await post(save)).status).toBe(200)
    expect(() => execution.completeJob({ ...lease, resultHash: "0".repeat(64) })).toThrow()
    expect(execution.getJob(job.id)?.state).toBe("cancelled")
  } finally {
    await book.close()
  }
})

it.each([true, false])("keeps corrections inert, draftOnly=%s", async (draftOnly) => {
  const bytes = illustrated('<img src="i.png"/>')
  const extracted = await extract(bytes, "epub")
  const book = await persistedSource(bytes, extracted, draftOnly ? { draftOnly } : {})
  const source = book.normalization
  const setup = book.setup.id
  const selection = {
    revision: source.id,
    original: source.editionHash,
    asset: source.assets?.[0],
    stage: "check",
    category: "candidate-with-image",
    recipient: "synthetic-only",
    decision: "affirmed",
    candidate: { kind: "transcription", text: "12 kg", writer: "fixture" },
  }
  const paths = { databasePath: book.databasePath, privateDataRoot: book.privateDataRoot }
  try {
    const history = book.storage.knowledge
    expect(history).toBeDefined()
    expect(history.review("foreign", setup, selection)).toBeNull()
    expect(history.review("owner-1", setup, { ...selection, original: "0".repeat(64) })).toBeNull()
    const first = history.review("owner-1", setup, selection)
    if (!first) throw new TypeError("Review not persisted")
    const edit = { parent: first, text: "12 g" }
    const grant = book.storage.sources.getGrant("grant-whole")
    expect(Boolean(grant)).toBe(!draftOnly)
    expect(history.correct("foreign", setup, edit)).toBeNull()
    expect(book.storage.sources.getGrant("grant-whole")).toEqual(grant)
    expect(history.correct("owner-1", setup, edit)).toBeTruthy()
    expect(book.storage.sources.getGrant("grant-whole")).toBeNull()
    expect(book.storage.sources.listActiveGrants()).toEqual([])
    if (grant)
      expect(() => book.storage.sources.appendGrant({ ...grant, id: "stale-grant" })).toThrow()
    expect(book.storage.fullBookConsent.isCurrentSource(source.editionId, source.id)).toBe(false)
    expect(book.storage.sources.getNormalization(source.id)).toEqual(source)
    expect(history.correct("owner-1", setup, edit)).toBeNull()
    const reopened = openStorage(paths)
    try {
      expect(reopened.sources.getGrant("grant-whole")).toBeNull()
      expect(reopened.knowledge.read("owner-1", setup)).toHaveLength(2)
    } finally {
      reopened.close()
    }
    const destination = library("restored-owner")
    restoreLibrary(destination, captureLibrary(paths))
    const restored = openStorage(destination)
    try {
      expect(restored.fullBookConsent.isCurrentSource(source.editionId, source.id)).toBe(false)
      expect(restored.knowledge.read("owner-1", setup)).toBeNull()
      expect(restored.knowledge.read("restored-owner", setup)).toMatchObject([
        { kind: "review", dispatch: false, accepted: false },
        { kind: "correction", text: "12 g", parent: first, dispatch: false, accepted: false },
      ])
      expect(restored.sources.listActiveGrants()).toEqual([])
      expect(restored.counts()).toMatchObject({ grants: draftOnly ? 0 : 1, jobs: 0, attempts: 0 })
      deleteLibraryItem(destination, { kind: "source", id: source.editionId })
      expect(restored.knowledge.read("restored-owner", setup)).toBeNull()
      expect(captureLibrary(destination).toString()).not.toContain("12 g")
    } finally {
      restored.close()
    }
  } finally {
    await book.close()
    cleanupLibraries()
  }
})

function illustrated(markup: string, bytes = pixel) {
  return zipFixture([
    ...epubEntries.map(({ name, text }) => ({
      name,
      text: text
        .replace("</body>", name === "book/chapter.xhtml" ? `${markup}</body>` : "</body>")
        .replace("</manifest>", '<item id="i" href="i.png" media-type="image/png"/></manifest>'),
    })),
    { name: "book/i.png", text: "", bytes },
  ])
}

it("retains repeated ambiguous image occurrences in immutable source history", async () => {
  const bytes = illustrated('<img src="i.png" alt="blank"/><p>中</p><img src="i.png"/>')
  const book = await persistedSource(bytes, await extract(bytes, "epub"), { draftOnly: true })
  try {
    const saved = book.storage.sources.getNormalization(book.normalization.id)

    expect(saved).toMatchObject({
      coverage: "partial",
      assets: [1, 2].map((order) => ({
        order,
        resource: "book/chapter.xhtml",
        path: "book/i.png",
        digest: createHash("sha256").update(pixel).digest("hex"),
        state: "unreviewed",
      })),
    })
    expect(book.storage.counts()).toMatchObject({ grants: 0, jobs: 0, attempts: 0 })
  } finally {
    await book.close()
  }
})

it("records unsafe references without preserving hostile instructions or guessing decoration", async () => {
  const bytes = illustrated(
    '<img src="https://invalid.example/sentinel"/><img src="../../sentinel"/><img/><img src="i.png"/>',
    Buffer.from("<svg onload='sentinel'/>"),
  )
  const { normalization } = await extract(bytes, "epub")

  expect(normalization).toMatchObject({
    assets: ["unsafe", "unsafe", "unavailable", "unsupported"].map((state) => ({ state })),
  })
  expect(JSON.stringify(normalization)).not.toContain("sentinel")
})

it("leaves oversized assets unresolved without attempting image decoding", async () => {
  const bytes = illustrated('<img src="i.png"/>', Buffer.alloc(1_048_577))
  const { normalization } = await extract(bytes, "epub")

  expect(normalization).toMatchObject({ coverage: "partial", assets: [{ state: "over-limit" }] })
})

it("binds the review to exact original, revision, occurrence and candidate without acceptance", async () => {
  const { normalization } = await extract(illustrated('<img src="i.png"/>'), "epub")
  const selection = {
    revision: normalization.id,
    original: normalization.editionHash,
    asset: normalization.assets?.[0],
    stage: "check",
    category: "candidate-with-image",
    recipient: "synthetic-only",
    decision: "affirmed",
    candidate: { kind: "transcription", text: "変更しない。12 kg", writer: "fixture" },
  }
  const review = recoveryReview(normalization, selection)

  expect(review).toMatchObject({ dispatch: false, reason: "unsupported-route", accepted: false })
  expect(Object.isFrozen(review)).toBe(true)
  expect(Object.isFrozen(review.selection)).toBe(true)
  for (const change of [
    { revision: "normalization-other" },
    { original: "0".repeat(64) },
    { asset: { ...selection.asset, order: 2 } },
    { asset: { ...selection.asset, digest: "0".repeat(64) } },
    { category: "image" },
    { category: "book-text" },
    { stage: "read", category: "representation" },
    { candidate: { ...selection.candidate, writer: "human" } },
  ]) {
    expect(recoveryReview(normalization, { ...selection, ...change })).toMatchObject({
      dispatch: false,
      selection: null,
    })
  }
})

it.each(["declined", "revoked", "undecided"])("blocks %s", async (decision) => {
  const { normalization } = await extract(illustrated('<img src="i.png"/>'), "epub")
  const review = recoveryReview(normalization, {
    revision: normalization.id,
    original: normalization.editionHash,
    asset: normalization.assets?.[0],
    stage: "interpret",
    category: "image",
    recipient: "synthetic-only",
    decision,
  })
  expect(review).toMatchObject({ dispatch: false, accepted: false, reason: decision })
})
