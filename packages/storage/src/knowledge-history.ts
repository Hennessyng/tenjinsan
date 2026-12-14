import { contentDigest, recoveryReview, type SetupRevisionId } from "@reading-studio/contracts"
import { z } from "zod"
import type { StorageContext } from "./database.ts"
import type { FullBookConsentRepository } from "./full-book-consent.ts"
import { fullBookSourcePreview } from "./full-book-preview.ts"
import {
  Edit,
  fingerprint,
  followsInterpretation,
  history,
  KnowledgeRecord,
  LocalNote,
} from "./knowledge-record.ts"
import { recoveryPending } from "./recovery-lineage.ts"
import type { SourceRepository } from "./sources.ts"

const Command = z.discriminatedUnion("action", [
  LocalNote.extend({ action: z.literal("note"), expected: z.string() }),
  z.strictObject({ action: z.enum(["abandon", "resolve"]), expected: z.string() }),
])

function safely<T>(operation: () => T) {
  try {
    return operation()
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof TypeError)
      return null
    throw error
  }
}

export class KnowledgeHistory {
  constructor(
    private readonly context: StorageContext,
    private readonly sources: SourceRepository,
    private readonly currentSource: Pick<FullBookConsentRepository, "isCurrentSource">,
  ) {}

  pending(id: SetupRevisionId) {
    return recoveryPending(this.context, id)
  }

  private current(owner: string, id: SetupRevisionId, historical = false) {
    const setup = this.sources.getSetup(id)
    if (!setup || this.sources.getLatestSetup(setup.studyId)?.id !== id) return null
    const studies = this.sources.listStudiesByEdition(setup.editionId)
    if (!studies.some((s) => s.id === setup.studyId && s.ownerId === owner)) return null
    const source = this.sources.getNormalization(setup.analysis.normalizationRevisionId)
    if (!source || source.editionHash !== setup.analysis.editionHash) return null
    if (!historical && !this.currentSource.isCurrentSource(setup.editionId, source.id)) return null
    return { setup, source }
  }

  read(owner: string, id: SetupRevisionId) {
    const binding = this.current(owner, id, true)
    return binding ? safely(() => history(this.context.sqlite, binding).entries) : null
  }

  private busy(owner: string, edition: string, hash: string) {
    const sqlite = this.context.sqlite
    const work = fullBookSourcePreview(sqlite, owner, hash)
    if (work.pending || work.awaitingOwner || work.activeConsents) return true
    return Boolean(
      sqlite
        .prepare(
          `SELECT 1 FROM jobs j JOIN setup_revisions s ON s.id=j.setup_revision_id
           WHERE s.edition_id=? AND j.state IN ('queued','running','paused')
           UNION ALL SELECT 1 FROM live_study_scope_jobs
           WHERE owner_id=? AND source_hash=? AND state IN ('queued','running','paused')
           UNION ALL SELECT 1 FROM full_book_jobs j JOIN full_book_consents c ON c.id=j.consent_id
           WHERE c.owner_id=? AND c.source_hash=? AND j.state IN ('queued','running','paused')
           LIMIT 1`,
        )
        .get(edition, owner, hash, owner, hash),
    )
  }

  status(owner: string, setupId: SetupRevisionId) {
    const binding = this.current(owner, setupId, true)
    if (!binding?.source.assets?.length) return null
    const db = this.context.sqlite
    const latest = db
      .prepare(
        "SELECT id FROM normalization_revisions WHERE edition_id=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(binding.source.editionId)
    const revision = z.object({ id: z.string() }).parse(latest).id
    const records = safely(() => history(db, binding))
    if (!records) return null
    const { heads, entries } = records
    const active = revision === binding.source.id && !this.pending(setupId)
    const paused = entries.some((entry) => revision === `recovery-pending-${entry.id}`)
    const hadGrant = Boolean(
      db
        .prepare("SELECT 1 FROM transmission_grants WHERE setup_revision_id=? AND kind!='revoked'")
        .get(setupId),
    )
    return {
      revision,
      state: active ? "open" : paused ? "paused" : "superseded",
      hadGrant,
      accepted: false,
      busy: this.busy(owner, binding.source.editionId, binding.source.editionHash),
      assets: binding.source.assets.map(({ order, resource, state }) => {
        const head = entries.find((entry) => entry.id === heads.get(order))
        const text = head?.kind === "note" || head?.kind === "correction" ? head.text : ""
        return { order, resource, state, text }
      }),
    } as const
  }

  local(owner: string, setupId: SetupRevisionId, input: unknown) {
    const command = Command.safeParse(input)
    if (!command.success) return null
    const apply = this.context.sqlite.transaction(() => {
      const status = this.status(owner, setupId)
      const binding = this.current(owner, setupId, true)
      const { action, expected } = command.data
      if (!binding || !status || status.busy || status.revision !== expected) return null
      if (status.state === "superseded") return null
      if (command.data.action === "note") {
        const { order, text } = command.data
        if (!status.assets[order - 1]) return null
        if (!this.append(owner, setupId, { kind: "note", order, text })) return null
      } else {
        if (status.state !== "paused") return null
        const id = `recovery-${action}-${contentDigest(expected)}`
        this.sources.appendNormalization({
          parentRevisionId: expected,
          record: { ...binding.source, id, coverage: "partial" },
        })
      }
      return this.status(owner, setupId)
    })
    return safely(() => apply.immediate())
  }

  review(owner: string, id: SetupRevisionId, selection: unknown) {
    return this.append(owner, id, { kind: "review", selection })
  }

  correct(owner: string, id: SetupRevisionId, input: unknown) {
    const edit = Edit.safeParse(input)
    return edit.success ? this.append(owner, id, { kind: "correction", ...edit.data }) : null
  }

  graph(
    owner: string,
    id: SetupRevisionId,
    candidate: Readonly<{ index: string; recipe: string; edges: unknown }>,
  ) {
    return this.append(owner, id, { ...candidate, kind: "graph" })
  }

  private append(owner: string, setupId: SetupRevisionId, input: object) {
    const db = this.context.sqlite
    const write = db.transaction(() => {
      const binding = this.current(owner, setupId, true)
      if (!binding) return null
      const records = safely(() => history(db, binding))
      if (!records) return null
      const { entries, heads } = records
      const parsed = KnowledgeRecord.safeParse({
        ...input,
        setupId,
        source: fingerprint(binding),
        version: "local-history-1",
        dispatch: false,
        accepted: false,
        revision: entries.length + 1,
      })
      if (!parsed.success) return null
      const record = parsed.data
      const changing = record.kind === "correction" || record.kind === "note"
      const status = changing || record.kind === "review" ? this.status(owner, setupId) : null
      if (record.kind === "graph") {
        if (!this.current(owner, setupId)) return null
      } else if (!status || status.state === "superseded" || status.busy) return null
      switch (record.kind) {
        case "note":
          break
        case "review":
          if (status?.state !== "open" || !followsInterpretation(record, entries, heads))
            return null
          if (!recoveryReview(binding.source, record.selection).selection) return null
          break
        case "correction":
          if (![...heads.values()].includes(record.parent)) return null
          break
        case "graph": {
          const old = entries.find((e) => e.kind === "graph" && e.index === record.index)
          if (old) return old.id
          break
        }
      }
      const json = JSON.stringify(record)
      const id = contentDigest(json)
      const sql =
        "INSERT INTO knowledge_history (id,setup_id,revision,record_json) VALUES (?,?,?,?)"
      db.prepare(sql).run(id, setupId, record.revision, json)
      history(db, binding)
      if (changing && status) {
        this.sources.appendNormalization({
          parentRevisionId: status.revision,
          record: { ...binding.source, id: `recovery-pending-${id}`, coverage: "partial" },
        })
        db.prepare(
          `DELETE FROM prose_indexes WHERE setup_id IN
           (SELECT id FROM setup_revisions WHERE edition_id=?)`,
        ).run(binding.setup.editionId)
      }
      return id
    })
    return write.immediate()
  }
}
