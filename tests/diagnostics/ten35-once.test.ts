import { expect, it, vi } from "vitest"
import { z } from "zod"
import { digest } from "./ten35/diagram.ts"
import { connection, fixture } from "./ten35/fixture.ts"
import { launch, readiness } from "./ten35/launch.ts"
import { observeOnce } from "./ten35/once.ts"

const answer = {
  labels: ["A", "B", "C", "D"],
  arrows: [
    ["A", "B"],
    ["C", "A"],
  ],
  isolated: ["D"],
  uncertain: false,
}

it("sends one extracted image in one managed turn even under a race and reopen", async () => {
  const { flow, run, requests } = await fixture(answer)
  const before = flow.storage.counts()
  const results = await Promise.all([run(), run()])
  expect(results.map((r) => r.outcome).sort()).toEqual(["already-used", "match"])
  const [line, end] = (await requests()).split("\n")
  expect(end).toBe("")
  const turn = z
    .strictObject({
      model: z.literal("study-model"),
      threadId: z.string(),
      outputSchema: z.object({
        additionalProperties: z.literal(false),
        required: z.tuple([
          z.literal("labels"),
          z.literal("arrows"),
          z.literal("isolated"),
          z.literal("uncertain"),
        ]),
      }),
      environments: z.tuple([]),
      input: z.tuple([
        z.strictObject({ type: z.literal("text"), text: z.string(), text_elements: z.tuple([]) }),
        z.strictObject({
          type: z.literal("image"),
          url: z.string().regex(/^data:image\/png;base64,/u),
        }),
      ]),
    })
    .parse(JSON.parse(line ?? ""))
  const png = Buffer.from(turn.input[1].url.slice(22), "base64")
  expect(results).toContainEqual({
    outcome: "match",
    summary: "A points to B; C points to A. D is isolated.",
    imageDigest: digest(png),
    frameBytes: expect.any(Number),
  })
  expect(png.readUInt32BE(16)).toBe(256)
  expect(png.readUInt32BE(20)).toBe(160)
  expect(Buffer.byteLength(line ?? "")).toBeLessThan(32000)
  expect(flow.storage.counts()).toEqual(before)
  await flow.reopen()
  expect(await run()).toEqual({ outcome: "already-used" })
  expect((await requests()).trim().split("\n")).toHaveLength(1)
  expect(flow.network).not.toHaveBeenCalled()
})

it("refuses unsupported extra launch arguments before any app access", async () => {
  expect(await launch(["--approved-once", "other.epub"])).toEqual({ outcome: "blocked" })
  expect(await launch([])).toEqual({ outcome: "blocked" })
  expect(await launch(["--approved-once"])).toEqual({ outcome: "retry-control-unavailable" })
  expect(await launch(["--offline"])).toMatchObject({ outcome: "extracted" })
})

it("routes only explicit native retry consent and a reviewed snapshot to the one-use guard", async () => {
  const { flow } = await fixture(answer)
  const snapshot = readiness(connection(flow), "study-model")
  if (!snapshot) throw new TypeError("Missing fixture model")
  const mode = "--one-app-start-accept-native-retries"
  const run = vi.fn((approved: typeof snapshot) =>
    observeOnce(connection(flow), flow.options.privateDataRoot, approved),
  )
  for (const args of [
    [mode],
    [mode, snapshot.model],
    [mode, snapshot.model, "invalid"],
    ["--approved-once", snapshot.model, snapshot.binding],
    [mode, snapshot.model, snapshot.binding, "image.png"],
  ]) {
    expect(await launch(args, run)).toEqual({ outcome: "blocked" })
  }
  expect(run).not.toHaveBeenCalled()
  const args = [mode, snapshot.model, snapshot.binding]
  expect(await launch(args, run)).toMatchObject({ outcome: "match" })
  expect(await launch(args, run)).toEqual({ outcome: "already-used" })
  expect(flow.session.session).toHaveBeenCalledTimes(1)
})

it.each(["preamble-null", "preamble-missing"])(
  "handles %s before local scoring",
  async (fixtureTransport) => {
    const { run } = await fixture({ fixtureTransport, answer })
    expect(await run()).toMatchObject({
      outcome: "match",
      summary: "A points to B; C points to A. D is isolated.",
    })
  },
)

it("retains the selected model across reordering and hides the destination", async () => {
  const { flow, run } = await fixture(answer)
  const other = { model: "other-model", label: "Other" }
  flow.session.status.mockReturnValue({
    ...flow.metadata,
    models: [other, ...flow.metadata.models],
  })
  expect(Object.keys(readiness(connection(flow), other.model) ?? {})).toEqual(["model", "binding"])
  expect(readiness(connection(flow), "missing")).toBeNull()
  expect(await run()).toMatchObject({ outcome: "match" })
})

it("refuses a changed connection revision before opening the managed session", async () => {
  const { flow, run } = await fixture(answer)
  flow.storage.subscriptionConnections.disconnect(
    flow.authority().installationId,
    "chatgpt-subscription",
  )
  expect(await run()).toEqual({ outcome: "stale-selection" })
  expect(flow.session.session).not.toHaveBeenCalled()
})

it("refuses an unreviewed selection before session acquisition", async () => {
  const { flow } = await fixture(answer)
  const result = await observeOnce(connection(flow), flow.options.privateDataRoot, {
    model: "study-model",
    binding: "0".repeat(64),
  })
  expect(result.outcome).toBe("stale-selection")
  expect(flow.session.session).not.toHaveBeenCalled()
})

it("does not expose fenced model output", async () => {
  const { run } = await fixture(`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``)
  const result = await run()
  expect(result.outcome).toBe("unknown")
  expect(result).not.toHaveProperty("summary")
})

it.each([
  {
    reply: {
      ...answer,
      arrows: [
        ["B", "A"],
        ["C", "A"],
      ],
    },
    outcome: "wrong",
  },
  { reply: { ...answer, uncertain: true }, outcome: "unknown" },
  { reply: { fixtureTransport: "bad-request" }, outcome: "unsupported" },
  { reply: { fixtureTransport: "disconnect" }, outcome: "unknown" },
  { reply: { fixtureTransport: "incomplete", ...answer }, outcome: "unknown" },
  { reply: { fixtureTransport: "model-fallback" }, outcome: "unsupported" },
])("stops on $outcome without exposing response text or retrying", async ({ reply, outcome }) => {
  const { flow, run, requests } = await fixture(reply)
  const result = await run()
  expect(result.outcome).toBe(outcome)
  expect(JSON.stringify(result)).not.toContain("PRIVATE")
  expect(await run()).toEqual({ outcome: "already-used" })
  expect(flow.session.session).toHaveBeenCalledTimes(1)
  expect((await requests()).split("\n").filter(Boolean)).toHaveLength(
    "fixtureTransport" in reply && reply.fixtureTransport === "model-fallback" ? 0 : 1,
  )
})
