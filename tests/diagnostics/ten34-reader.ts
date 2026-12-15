import { createProductionApplication } from "@reading-studio/server/production-app"
import { expect } from "vitest"
import { z } from "zod"
import { loadStudioAssets } from "../../apps/server/src/studio-assets.ts"
import {
  completedInvocation,
  type ManagedWorkflow,
} from "../../apps/worker/tests/managed-workflow-fixture.ts"
import {
  lessonOutput,
  outlineOutput,
  questionOutput,
} from "../../apps/worker/tests/managed-workflow-outputs.ts"
import { pendingQuestions } from "../../apps/worker/tests/managed-workflow-steps.ts"
import { downloadGenerated } from "./ten46-browser.ts"

export async function denseReader(flow: ManagedWorkflow) {
  const { storage, studyId, setupId, normalizationId, options } = flow
  const origin = "http://127.0.0.1:8787"
  const app = createProductionApplication({
    storage,
    privateRoot: options.privateDataRoot,
    capacity: flow.capacity,
    assets: loadStudioAssets("apps/studio/dist"),
    config: {
      databasePath: options.databasePath,
      host: "127.0.0.1",
      port: 8787,
      trustedOrigins: [origin],
      trustProxy: false,
    },
  })
  const post = async (path: string, data: unknown) => {
    const response = await app.request(origin + path, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(data),
    })
    expect(response.status, path).toBeLessThan(400)
    return response
  }
  const path = `/api/checked-summaries/${normalizationId}/${setupId}`
  const opened = z
    .object({ binding: z.string() })
    .parse(await (await post(path, { kind: "open" })).json())
  const choice = z
    .object({
      binding: z.string(),
      view: z.object({
        question: z.object({ en: z.string(), ja: z.string() }),
        passages: z.array(z.object({ text: z.string(), anchor: z.string() })),
      }),
    })
    .parse(
      await (await post(path, { kind: "save", choice: "compare", binding: opened.binding })).json(),
    )
  const { question, passages } = choice.view
  expect(question.en).toContain(passages[0]?.text)
  expect(question.ja).toContain(passages.at(-1)?.text)
  expect(passages.length).toBeGreaterThanOrEqual(6)
  for (const p of passages) {
    const original = await app.request(
      `${origin}${path}?anchor=${p.anchor}&binding=${choice.binding}`,
    )
    expect(await original.json()).toMatchObject({ span: { originalFragment: p.text } })
  }
  const check = async () => completedInvocation(await flow.invoke({ fixtureAction: "supported" }))
  completedInvocation(await flow.invoke(questionOutput(flow, pendingQuestions(flow))))
  await check()
  await downloadGenerated(flow, app, { question })
  const brief = storage.briefs.current(studyId)?.draft
  if (!brief) throw new TypeError("Missing brief")
  expect(brief.content.originalQuestion).toEqual(question)
  await post(`/api/briefs/${studyId}`, { action: "approve", revisionId: brief.id })
  const outlinePath = `/api/outlines/${studyId}`
  await post(outlinePath, { action: "generate", briefRevisionId: brief.id, expectedRevisionId: "" })
  const proposed = outlineOutput(flow, brief.id)
  expect(proposed.sections).toHaveLength(2)
  expect(new Set(proposed.sections.flatMap((s) => s.sources.map((t) => t.blockId))).size).toBe(82)
  completedInvocation(await flow.invoke(proposed))
  await check()
  const outline = storage.outlines.current(studyId)?.draft
  if (!outline) throw new TypeError("Missing outline")
  await post(outlinePath, { action: "approve", revisionId: outline.id })
  let lessonId = ""
  for (const [index, section] of proposed.sections.entries()) {
    expect(new Set(section.sources.map((s) => s.blockId)).size).toBe(82)
    const draft = lessonOutput(flow, index)
    const job = completedInvocation(await flow.invoke(draft))
    if (!index) lessonId = `lesson-${job.id}`
    expect(storage.workflow.getLesson(lessonId)).toBeNull()
    await check()
    verifyDraft(await flow.requests(), draft, section.sources)
  }
  const lesson = storage.workflow.getLesson(lessonId)
  if (!lesson) throw new TypeError("Missing lesson")
  expect(lesson.sections.map((s) => s.title)).toEqual(proposed.sections.map((s) => s.title))
  for (const [index, section] of lesson.sections.entries())
    expect(section.attribution).toMatchObject({ sources: proposed.sections[index]?.sources })
  const turns = await flow.requests()
  const sizes = turns.map((turn) => Buffer.byteLength(JSON.stringify(turn)))
  console.info("Dense journey request sizes", sizes)
  expect(Math.max(...sizes)).toBeLessThanOrEqual(flow.capacity.maxRequestBytes)
  await downloadGenerated(flow, app, { question, lessonId: lesson.id })
  expect(flow.network).not.toHaveBeenCalled()
}

function verifyDraft(
  turns: Awaited<ReturnType<ManagedWorkflow["requests"]>>,
  draft: ReturnType<typeof lessonOutput>,
  sources: ReturnType<typeof outlineOutput>["sections"][number]["sources"],
) {
  const frame = turns
    .at(-1)
    ?.input[0]?.text.split("\n")
    .findLast((line) => line.startsWith("[{"))
  const [head, ...blocks] = z.array(z.unknown()).parse(JSON.parse(frame ?? ""))
  const checkData = z
    .object({
      citations: z.array(z.object({ block: z.number(), start: z.number(), end: z.number() })),
      interpretations: z.tuple([z.object({ text: z.string() })]),
    })
    .parse(head)
  expect(checkData.citations).toHaveLength(82)
  const restored: unknown = JSON.parse(checkData.interpretations[0].text, (_, value: unknown) => {
    const ref = z.strictObject({ citationIndex: z.number() }).safeParse(value)
    if (!ref.success) return value
    const entry = checkData.citations[ref.data.citationIndex]
    if (!entry) throw new Error("Missing citation")
    const block = z
      .object({
        resourcePath: z.string(),
        blockId: z.string(),
        start: z.number(),
        text: z.string(),
      })
      .parse(blocks[entry.block])
    const originalFragment = block.text.slice(entry.start - block.start, entry.end - block.start)
    const source = sources.find(
      (s) =>
        s.blockId === block.blockId &&
        s.resourcePath === block.resourcePath &&
        s.start === entry.start &&
        s.end === entry.end &&
        s.originalFragment === originalFragment,
    )
    if (!source) throw new Error("Foreign citation")
    return source
  })
  expect(restored).toEqual(draft)
}
