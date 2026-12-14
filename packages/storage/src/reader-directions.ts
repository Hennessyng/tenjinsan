import { contentDigest, Digest, type SetupRevisionId } from "@reading-studio/contracts"
import { z } from "zod"
import type { StorageContext } from "./database.ts"

const registry = {
  order: { en: "Follow the book in order", ja: "本の順に読む" },
  compare: { en: "Compare the opening and ending", ja: "冒頭と結末を比べる" },
  unsure: { en: "I’m not sure", ja: "まだ分からない" },
  skip: { en: "Skip", ja: "見送る" },
  general: { en: "Use the general route", ja: "全体を通して読む" },
}
const Choice = z.enum(["order", "compare", "unsure", "skip", "general"])
const Custom = z
  .string()
  .min(1)
  .max(1000)
  .refine((text) => text.trim().length > 0)
const localPrefix = "local-answer:"
const StoredChoice = z.union([
  Choice,
  z
    .string()
    .refine(
      (s) => s.startsWith(localPrefix) && Custom.safeParse(s.slice(localPrefix.length)).success,
    ),
])
const Command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("custom"), binding: Digest, text: Custom }),
  z.strictObject({ kind: z.literal("open") }),
  z.strictObject({ kind: z.literal("save"), binding: Digest, choice: Choice }),
  z.strictObject({ kind: z.enum(["decline", "revoke"]), binding: Digest }),
  z.strictObject({
    kind: z.literal("review"),
    binding: Digest,
    selected: z.tuple([z.enum(["order", "compare"])]),
    affirmative: z.literal(true),
  }),
])
const Saved = z.object({ revision: z.number().int().positive(), choice: StoredChoice })

const Direction = Saved.extend({
  scope: Digest,
  decision: z.enum(["save", "review", "decline", "revoke"]),
})

export function validateDirections(rows: readonly unknown[]) {
  const heads = new Map<string, z.infer<typeof Saved>>()
  for (const raw of rows) {
    const entry = Direction.parse(raw)
    const prior = heads.get(entry.scope)
    if (
      entry.revision !== (prior?.revision ?? 0) + 1 ||
      (entry.decision !== "save" && entry.choice !== prior?.choice) ||
      (entry.decision === "review" && !["compare", "order"].includes(entry.choice))
    )
      throw new TypeError("Invalid direction history")
    heads.set(entry.scope, entry)
  }
}

function directionBinding(scope: Digest, revision: number) {
  return contentDigest(JSON.stringify([scope, revision]))
}

export function currentDirection(context: StorageContext, setup: string, binding: Digest) {
  const heads = context.sqlite
    .prepare(
      `SELECT scope, MAX(revision) AS revision FROM reader_directions
       WHERE setup_id=? AND decision='save' GROUP BY scope`,
    )
    .all(setup)
  return heads.some((row) => {
    const head = Direction.pick({ scope: true, revision: true }).safeParse(row)
    return head.success && directionBinding(head.data.scope, head.data.revision) === binding
  })
}

export class ReaderDirections {
  constructor(private readonly context: StorageContext) {}

  apply(
    setup: SetupRevisionId,
    evidence: { readonly identity: Digest; readonly chapters: readonly number[] },
    input: unknown,
  ) {
    const parsed = Command.safeParse(input)
    if (!parsed.success) return { status: 400, error: "invalid-direction" } as const
    const command = parsed.data
    const scope = contentDigest(JSON.stringify(["local-follow-up-1", setup, evidence, registry]))
    const db = this.context.sqlite
    const stale = { status: 409, error: "stale-direction" } as const
    const rows = db
      .prepare(
        `SELECT scope, revision, decision, choice FROM reader_directions WHERE setup_id=? AND scope=?
         ORDER BY revision`,
      )
      .all(setup, scope)
    try {
      validateDirections(rows)
    } catch (error) {
      if (error instanceof z.ZodError || error instanceof TypeError) return stale
      throw error
    }
    const saved = Direction.optional().parse(rows.at(-1))
    let revision = saved?.revision ?? 0
    let choiceRevision = 0
    let answer = saved?.choice ?? null
    const binding = () => directionBinding(scope, revision)
    let unknown = 0
    for (const row of rows) {
      const entry = Direction.parse(row)
      if (entry.decision === "save") {
        choiceRevision = entry.revision
        unknown = ["unsure", "skip"].includes(entry.choice) ? unknown + 1 : 0
      }
    }
    const decision = command.kind === "custom" ? "save" : command.kind
    if (command.kind !== "open") {
      if (binding() !== command.binding) return stale
      if (command.kind === "custom") answer = localPrefix + command.text
      if (command.kind === "save") answer = command.choice
      if (!answer || (command.kind === "review" && command.selected[0] !== answer)) return stale
      if (decision === "save") unknown = ["unsure", "skip"].includes(answer) ? unknown + 1 : 0
      if (unknown > 2) return stale
      revision++
      const write = db
        .prepare(
          `INSERT INTO reader_directions (setup_id,scope,revision,decision,choice)
           VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING`,
        )
        .run(setup, scope, revision, decision, answer)
      if (!write.changes) return stale
      if (decision === "save") choiceRevision = revision
    }
    const choice = Choice.safeParse(answer).data ?? null
    const route = !choice || unknown ? [] : [...evidence.chapters]
    if (choice === "compare" && route.length > 2) route.splice(1, 0, ...route.splice(-1))
    const preview = command.kind === "review" ? { selected: command.selected } : null
    return {
      status: 200,
      binding: binding(),
      choiceBinding: directionBinding(scope, choiceRevision),
      lastDecision: decision === "open" ? (saved?.decision ?? null) : decision,
      custom: answer?.startsWith(localPrefix) ? answer.slice(localPrefix.length) : null,
      step: unknown === 1 ? "outcome" : unknown === 2 ? "wait" : "choose",
      registry,
      choice,
      route,
      transmission: "not-sent",
      preview,
      serialized: preview ? JSON.stringify(preview) : null,
    } as const
  }
}
