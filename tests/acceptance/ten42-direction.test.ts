import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect, it } from "vitest"
import { z } from "zod"
import { bookFixtureTurns } from "../../apps/worker/tests/book-map-route-fixture.ts"
import { importBook, inventory, RulesAdapter } from "./ten28-book.ts"
import { exerciseNormalV4 } from "./ten29/normal-v4-fixture.ts"

const origin = "http://127.0.0.1:8787"
const state = z.object({
  binding: z.string(),
  choice: z.string().nullable(),
  route: z.array(z.number()),
})
const preview = z.object({
  preview: z.strictObject({ selected: z.tuple([z.enum(["order", "compare"])]) }),
  serialized: z.string(),
  view: z.object({
    kind: z.enum(["sequence", "comparison"]),
    question: z.object({ en: z.string(), ja: z.string() }),
    passages: z.array(z.object({ anchor: z.string(), text: z.string() })),
  }),
})

it("binds local directions to checked evidence without granting or replaying disclosure", async () => {
  const book = await importBook()
  try {
    const run = await exerciseNormalV4(book, new RulesAdapter())
    if (run.kind !== "processed") throw new TypeError("No analysis")
    const turns = bookFixtureTurns(book)
    const app = createProductionApplication({
      storage: book.storage,
      privateRoot: book.privateDataRoot,
      config: {
        databasePath: book.databasePath,
        host: "127.0.0.1",
        port: 8787,
        trustedOrigins: [origin],
        trustProxy: false,
      },
    })
    const path = `${origin}/api/checked-summaries/${book.normalization.id}/${run.setup.id}`
    const post = (value: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(value),
      })
    const load = async (value: unknown) => {
      const response = await post(value)
      expect(response.status).toBe(200)
      return state.parse(await response.json())
    }
    const first = await load({ kind: "open" })
    expect(first.choice).toBeNull()
    const save = (binding: string, choice: string) => load({ kind: "save", binding, choice })
    const before = book.storage.counts()
    const text = "custom-canary: compare / 選択しない"
    const custom = await load({ kind: "custom", binding: first.binding, text })
    expect(await (await post({ kind: "open" })).json()).toMatchObject({
      custom: text,
      route: [],
      view: null,
      serialized: null,
    })
    const order = await save(custom.binding, "order")
    const opt = { kind: "review", binding: order.binding, selected: ["order"], affirmative: true }
    expect((await post({ ...opt, query: "private-canary" })).status).toBe(400)
    expect((await post({ ...opt, affirmative: false })).status).toBe(400)
    expect((await post({ ...opt, selected: ["compare"] })).status).toBe(409)
    expect((await post({ ...opt, selected: [text] })).status).toBe(400)
    expect((await post({ ...opt, registry: { order: text } })).status).toBe(400)
    const search = await app.request(`${origin}/api/discovery/${run.setup.id}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ kind: "search", query: "search-canary" }),
    })
    expect(search.status).toBe(200)
    const review = await (await post(opt)).json()
    expect(review).toMatchObject({ preview: { selected: ["order"] }, transmission: "not-sent" })
    const revoked = await load({ kind: "revoke", binding: state.parse(review).binding })
    expect((await post(opt)).status).toBe(409)
    expect(revoked.choice).toBe("order")
    expect(await (await post({ kind: "open" })).json()).toMatchObject({
      lastDecision: "revoke",
      transmission: "not-sent",
      preview: null,
    })
    const compare = await save(revoked.binding, "compare")
    expect(compare.route).not.toEqual(order.route)
    expect([...compare.route].sort()).toEqual(order.route)
    const changed = await (
      await post({ ...opt, binding: compare.binding, selected: ["compare"] })
    ).json()
    const sequence = preview.parse(review)
    const contrast = preview.parse(changed)
    expect(contrast.view.question).not.toEqual(sequence.view.question)
    expect(sequence.serialized).toBe('{"selected":["order"]}')
    expect(contrast.serialized).toBe('{"selected":["compare"]}')
    expect(contrast.view.kind).toBe("comparison")
    expect(sequence.view.kind).toBe("sequence")
    expect(sequence.view.passages.map((p) => p.text)).toEqual(inventory)
    expect(contrast.view.passages.map((p) => p.text)).toEqual(
      compare.route.map((i) => inventory[i]),
    )
    const anchor = contrast.view.passages[1]?.anchor
    const link = `${path}?anchor=${anchor}&binding=${state.parse(changed).binding}`
    expect(await (await app.request(link)).json()).toMatchObject({
      span: { originalFragment: inventory[3] },
    })
    expect(changed).toMatchObject({ preview: { selected: ["compare"] } })
    const declined = await load({ kind: "decline", binding: state.parse(changed).binding })
    expect((await app.request(link)).status).toBe(409)
    expect(await load({ kind: "open" })).toEqual(declined)
    expect(await (await post({ kind: "open" })).json()).toMatchObject({
      lastDecision: "decline",
      transmission: "not-sent",
      preview: null,
    })
    const unsure = await save(declined.binding, "unsure")
    expect(unsure.route).toEqual([])
    expect(await (await post({ kind: "open" })).json()).toMatchObject({ step: "outcome" })
    expect((await post({ ...opt, binding: unsure.binding })).status).toBe(409)
    const waiting = await save(unsure.binding, "skip")
    expect(waiting.route).toEqual([])
    expect(await (await post({ kind: "open" })).json()).toMatchObject({ step: "wait" })
    expect((await save(waiting.binding, "general")).route).toEqual(order.route)
    expect(bookFixtureTurns(book)).toEqual(turns)
    expect(book.storage.counts()).toMatchObject({
      grants: before.grants,
      attempts: before.attempts,
      jobs: before.jobs,
    })
  } finally {
    await book.close()
  }
}, 30000)
