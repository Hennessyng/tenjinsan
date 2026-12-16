import {
  localToolInput,
  StudySetupRevision,
  validatedBatchedSetupSources,
} from "@reading-studio/contracts"
import { prepareBookMapScope } from "@reading-studio/generation"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import type { ProviderReceipt, StructuredRequest } from "@reading-studio/providers"
import { createApp } from "@reading-studio/server/app"
import { studySetupSend } from "@reading-studio/server/study-setup-send"
import { expect, it } from "vitest"
import { z } from "zod"
import { productionIntake } from "../../apps/server/src/intake.ts"
import {
  bookFixtureAuthority,
  bookFixtureCapacity,
} from "../../apps/worker/tests/book-map-route-fixture.ts"
import { wholeBookWorker } from "../../apps/worker/tests/whole-book-fixture.ts"
import { importBook, inventory, RulesAdapter } from "./ten28-book.ts"
import { checkDenseWindows, resumeReading } from "./ten34-resume.ts"

const capacity = { ...bookFixtureCapacity, grouping: "adjacent-headings-1" } as const
const origin = "http://127.0.0.1:8787"
const passage = z.object({
  resourcePath: z.string(),
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
})

class PackedRules extends RulesAdapter {
  constructor(readonly control: "none" | "interrupt" | "missing" | "altered") {
    super()
  }

  override async dispatch(request: StructuredRequest): Promise<ProviderReceipt> {
    const [head, ...rest] = z
      .array(z.unknown())
      .parse(JSON.parse(request.prompt.split("\n").at(-1) ?? ""))
    if (z.object({ kind: z.string() }).parse(head).kind !== "chapter-map") {
      const reply = await super.dispatch(request)
      const check = z
        .object({
          task: z.literal("map-omission"),
          interpretations: z.array(z.object({ text: z.string() })),
        })
        .safeParse(head)
      if (!check.success || reply.kind !== "output") return reply
      const original = passage.array().parse(rest)
      const contradicted = check.data.interpretations.some((item) => item.text === "No exemption")
      if (!contradicted || !original.some((p) => p.text === inventory[1])) return reply
      return { ...reply, text: reply.text.replaceAll('"supported"', '"contradicted"') }
    }
    const rows = passage.array().parse(rest)
    this.requests.push(request)
    this.stages.push("chapter-map")
    this.mapped.push(...rows)
    const claims = rows.flatMap(({ text, ...citation }) => {
      if (this.control === "missing" && text === inventory[1]) return []
      const claim = this.control === "altered" && text === inventory[1] ? "No exemption" : text
      return [{ text: claim, citations: [citation] }]
    })
    const summary = {
      text: claims.map((c) => c.text).join(" "),
      citations: claims.flatMap((c) => c.citations),
    }
    const result = {
      complete: true,
      claimStatus: "claims",
      purpose: null,
      claims,
      summary,
      concepts: [],
      definitions: [],
      examples: [],
      qualifications: [],
      uncertainties: [],
    }
    return {
      kind: "output",
      text: JSON.stringify(
        this.control === "interrupt" && rows.some((r) => r.text === inventory[3])
          ? { fixtureTransport: "incomplete" }
          : result,
      ),
      usage: { kind: "unknown" },
    }
  }
}

it.each(["none", "interrupt", "missing", "altered", "dense"] as const)(
  "restores uploaded adjacent headings through ordinary setup and worker: %s",
  async (fault) => {
    const fixture = await importBook()
    const { storage, directory } = fixture
    const root = `${directory}/upload`
    const adapter = new PackedRules(fault === "dense" ? "none" : fault)
    try {
      bookFixtureAuthority(fixture, capacity)
      const app = createApp({
        serverHost: "127.0.0.1",
        reviewStorage: storage,
        sources: storage.sources,
        libraryOwnerId: "owner-1",
        bookMapCapacity: capacity,
        onSetupSend: studySetupSend(storage, true, { localSubscriptions: true, capacity }),
        upload: {
          root,
          onAccepted: productionIntake(storage, root),
          limits: {
            compressedBytes: 8192,
            decompressedBytes: 8192,
            entryBytes: 4096,
            entries: 10,
          },
        },
        security: {
          trustedOrigins: [origin],
          trustProxy: false,
          apiBodyBytes: 8192,
          loginBodyBytes: 4096,
          loginRateLimit: { attempts: 5, windowMs: 60000 },
          uploadBodyBytes: 8192,
        },
      })
      const body =
        fault === "dense"
          ? `<h1>First</h1>${"<p>Rain.</p>".repeat(80)}<h1>Last</h1>`
          : inventory.map((text) => `<h1>${text}</h1>`).join("")
      const bytes = zipFixture(
        epubEntries.map(({ name, text }) => ({
          name,
          text:
            name === "book/chapter.xhtml"
              ? text.replace(/<body>.*<\/body>/u, `<body>${body}</body>`)
              : text,
        })),
      )
      const uploaded = await app.request(`${origin}/api/imports/upload`, {
        method: "POST",
        headers: { origin, "content-type": "application/epub+zip" },
        body: bytes,
      })
      expect(uploaded.status).toBe(202)
      const { normalizationRevisionId: revision } = z
        .object({ normalizationRevisionId: z.string() })
        .parse(await uploaded.json())
      const path = `${origin}/api/study-setup/${revision}`
      const post = (url: string, value: unknown) =>
        app.request(url, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(value),
        })
      const draft = await post(path, { provider: "chatgpt-subscription", model: "study-model" })
      const { setupId } = z.object({ setupId: z.string() }).parse(await draft.json())
      const setup = storage.sources.getSetup(setupId)
      const source = storage.sources.getNormalization(revision)
      if (!setup || !source) throw new TypeError("No upload setup")
      const plan = setup.analysis.processing?.plan
      expect(setup.analysis.processing?.grouping).toBe("adjacent-headings-1")
      if (fault === "dense") {
        const windows = validatedBatchedSetupSources(setup, source)
        expect(windows.flat()).toHaveLength(82)
        checkDenseWindows({ setup, normalization: source, capacity }, windows)
        expect(Math.max(...windows.map((w) => w.length))).toBeLessThanOrEqual(32)
        expect(storage.execution.listSetupJobs(setupId)).toHaveLength(0)
        return
      }
      expect(setup.batchedVerificationReserve?.windowHashes).toHaveLength(2)
      const { grouping, ...legacy } = setup.analysis.processing ?? {}
      expect(grouping).toBe(capacity.grouping)
      const stale = { ...setup, analysis: { ...setup.analysis, processing: legacy } }
      expect(StudySetupRevision.safeParse(stale).success).toBe(false)
      expect(plan).toHaveLength(2)
      expect(plan?.map((p) => p.ranges.length)).toEqual([2, 2])
      expect(storage.execution.listSetupJobs(setupId)).toHaveLength(0)
      const review = await (await app.request(`${path}/${setupId}`)).json()
      const measured = z
        .object({ preparation: z.object({ measured: z.object({ bytes: z.array(z.number()) }) }) })
        .parse(review)
      const sent = await post(`${path}/${setupId}`, { decision: "send" })
      expect(sent.status).toBe(200)
      const { grantId } = z.object({ grantId: z.string() }).parse(await sent.json())
      expect(() => wholeBookWorker(fixture, adapter).pipeline.prepare(setupId, grantId)).toThrow(
        "capacity-unknown",
      )
      expect(adapter.requests).toHaveLength(0)
      const run = wholeBookWorker(fixture, adapter, capacity)
      const pending = storage.execution.listSetupJobs(setupId).filter((j) => j.state === "queued")
      expect(pending.length).toBe(1)
      await run.worker.runNext()
      const first = inventory.slice(0, 2)
      const before = fault === "missing" ? [...first, ...first] : first
      expect(adapter.mapped.map((r) => r.text)).toEqual(before)
      if (fault === "missing") expect(adapter.requests[1]?.schemaRepair).toBeDefined()
      const analysis = await resumeReading(fixture, adapter, { capacity, setupId, grantId })
      {
        const checked = await app.request(`${origin}/api/checked-summaries/${revision}/${setupId}`)
        expect(checked.status).toBe(fault === "none" ? 200 : 409)
        expect(analysis.status).toBe(fault === "none" ? "successful" : "partial")
        expect(storage.sources.getSetup(setupId)).toEqual(setup)
        if (fault === "none") {
          expect(adapter.mapped.map((p) => p.text)).toEqual(inventory)
          expect(adapter.checkedWindows).toEqual(inventory)
          expect(adapter.synthesisParts).toEqual(analysis.wholeBook?.parts.map((p) => p.id))
          const prompt = adapter.requests[2]?.prompt.split("\n").at(-1)
          const [header] = z.array(z.unknown()).parse(JSON.parse(prompt ?? ""))
          expect(z.object({ parents: z.array(z.unknown()) }).safeParse(header).success).toBe(true)
          expect(header).toMatchObject({
            parents: analysis.wholeBook?.maps.map((map) => ({
              groupId: map.groupId,
              parts: [map.partId],
              sections: map.claims.map((claim) => claim.sources[0]?.blockId),
            })),
          })
          const sizes = adapter.requests.slice(0, 2).map((r) => {
            return Buffer.byteLength(JSON.stringify(localToolInput("chatgpt-subscription", r)))
          })
          expect(sizes).toEqual(measured.preparation.measured.bytes)
        }
        if (fault === "interrupt") {
          expect(adapter.stages).not.toContain("book-synthesis")
          expect(analysis.wholeBook?.parts.at(-1)?.status).toBe("uncertain")
        }
        if (fault === "missing") expect(adapter.stages).not.toContain("book-synthesis")
        for (const missing of [false, true]) {
          const resources = source.resources.map((r) => {
            if (r.status === "excluded") return r
            const blocks = r.blocks.flatMap((b) => {
              if (b.text !== inventory[1]) return [b]
              return missing ? [] : [{ ...b, text: b.text.replace("exempt", "liable") }]
            })
            return { ...r, blocks }
          })
          expect(() => prepareBookMapScope(setup, { ...source, resources })).toThrow()
        }
      }
    } finally {
      await fixture.close()
    }
  },
  60000,
)
