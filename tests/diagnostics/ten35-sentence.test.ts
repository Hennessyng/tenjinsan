import { mkdir, readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { expect, it } from "vitest"
import { z } from "zod"
import { digest } from "./ten35/diagram.ts"
import { connection, fixture } from "./ten35/fixture.ts"
import { launch, readiness, type Snapshot } from "./ten35/launch.ts"
import { observeOnce } from "./ten35/once.ts"
import { extractDiagram, imagePin } from "./ten35/picture.ts"

const mode = "--sentence-once-accept-native-retries"

async function setup(reply: object | string) {
  const { flow, requests, run } = await fixture(reply)
  const root = flow.options.privateDataRoot
  const first = join(root, ".ten35-consumed")
  await mkdir(first)
  const original = await stat(first)
  const selected = readiness(connection(flow), "study-model", "sentence")
  if (!selected) throw new TypeError("Missing fixture selection")
  const send = (snapshot: Snapshot) => observeOnce(connection(flow), root, snapshot)
  const attempt = () => launch([mode, selected.model, selected.binding], send)
  return { attempt, send, run, flow, first, original, requests, selected }
}

it("retains an incorrect sentence verbatim for human comparison and never reopens test one", async () => {
  const sentence = "A yellow star sits above a purple oval."
  const { attempt, run, flow, first, original, requests } = await setup(sentence)
  const results = await Promise.all([attempt(), attempt()])
  expect(results.map((r) => r.outcome).sort()).toEqual(["already-used", "compare"])
  expect(results).toContainEqual(expect.objectContaining({ sentence, nativeRetries: "possible" }))
  expect(await run()).toEqual({ outcome: "already-used" })
  expect((await stat(first)).ino).toBe(original.ino)
  expect(await readFile(join(`${first}-sentence`, "answer.txt"), "utf8")).toBe(sentence)
  await flow.reopen()
  expect(await attempt()).toEqual({ outcome: "already-used" })
  const turn = z.object({
    outputSchema: z.never().optional(),
    input: z.tuple([
      z.strictObject({ type: z.literal("text"), text: z.string(), text_elements: z.tuple([]) }),
      z.strictObject({ type: z.literal("image"), url: z.string() }),
    ]),
  })
  const request = turn.parse(JSON.parse(await requests()))
  const image = await extractDiagram("sentence")
  expect(image?.imageDigest).not.toBe(imagePin)
  expect(request.input[1].url).toBe(`data:image/png;base64,${image?.png}`)
  const png = Buffer.from(request.input[1].url.slice(22), "base64")
  expect(digest(png)).toBe(image?.imageDigest)
  expect(png.readUInt8(25)).toBe(2)
  expect(flow.network).not.toHaveBeenCalled()
})

it("refuses the original binding in sentence mode and vice versa", async () => {
  const { send, selected, flow } = await setup("Test.")
  const old = readiness(connection(flow), selected.model)
  if (!old) throw new TypeError("Missing old binding")
  expect(selected.binding).not.toBe(old.binding)
  expect(await launch([mode, old.model, old.binding], send)).toEqual({ outcome: "stale-selection" })
  expect(await send({ model: selected.model, binding: selected.binding })).toEqual({
    outcome: "stale-selection",
  })
  expect(flow.session.session).not.toHaveBeenCalled()
})

it.each(["x".repeat(321), "Unsafe\noutput", "\u001b[2Jhidden", { fixtureTransport: "disconnect" }])(
  "stops on unsafe, excessive or lost output without a second turn",
  async (reply) => {
    const { attempt, flow } = await setup(reply)
    const result = await attempt()
    expect(result.outcome).toBe("unknown")
    expect(result).not.toHaveProperty("sentence")
    expect(await attempt()).toEqual({ outcome: "already-used" })
    expect(flow.session.session).toHaveBeenCalledTimes(1)
  },
)
