import { once } from "node:events"
import { createServer, type ServerResponse } from "node:http"
import { z } from "zod"
import { lessonReply } from "./production-wire-lesson.ts"
import { outlineReply } from "./production-wire-outline.ts"
import { productionWirePrompt } from "./production-wire-prompt.ts"
import { questions } from "./production-wire-questions.ts"

export type WireFault =
  | "normal"
  | "malformed-output"
  | "invalid-citation"
  | "hold"
  | "privacy-canary"

export function productionWireReply(
  prompt: string,
  fault: WireFault,
  provider: "openai" | "anthropic",
): unknown {
  const { instruction, retained } = productionWirePrompt(prompt)
  if (instruction.startsWith("Analyze only this source window"))
    return {
      claims: [
        {
          text:
            provider === "anthropic"
              ? "Anthropic synthetic fixture finding"
              : "Synthetic fixture source finding",
          start: 0,
          end: 1,
        },
      ],
      concepts: [],
      qualifications: [],
    }
  if (instruction.startsWith("Create distinct book-grounded bilingual choice lenses")) {
    const draft = questions(prompt)
    if (fault !== "invalid-citation") return draft
    const forged = {
      ...z.record(z.string(), z.unknown()).parse(draft.lenses[0]?.sources[0]),
      blockId: "forged-block",
    }
    return {
      ...draft,
      lenses: draft.lenses.map((lens) => ({
        ...lens,
        sources: [forged],
        complications: lens.complications.map((item) => ({ ...item, sources: [forged] })),
      })),
    }
  }
  if (instruction.startsWith("Write a bilingual teaching outline"))
    return outlineReply(prompt, retained)
  if (instruction.startsWith("Write a paired English/Japanese lesson")) {
    const draft = lessonReply(prompt)
    if (fault !== "privacy-canary") return draft
    return {
      ...draft,
      sections: draft.sections.map((section) => ({
        ...section,
        content: { ...section.content, en: "TASK31_PRIVATE_CANARY in projected study content" },
      })),
    }
  }
  throw new TypeError("Unexpected provider stage")
}

export async function startProductionWire(options?: {
  readonly port?: number
  readonly fault?: () => WireFault
  readonly onRequest?: (metric: {
    readonly bodyBytes: number
    readonly sectionId: string | null
    readonly fault: WireFault
    readonly provider: "openai" | "anthropic"
  }) => void
}) {
  const requests: unknown[] = []
  const metrics: {
    readonly bodyBytes: number
    readonly sectionId: string | null
    readonly fault: WireFault
    readonly provider: "openai" | "anthropic"
  }[] = []
  const held = new Set<ServerResponse>()
  let selectedFault: WireFault = "normal"
  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models/user") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          data: [
            {
              id: "gpt-4.1-mini",
              name: "Synthetic model",
              supported_parameters: ["structured_outputs"],
            },
          ],
        }),
      )
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks)
    const wireRequest: unknown = JSON.parse(body.toString())
    requests.push(wireRequest)
    const provider: "openai" | "anthropic" = request.url === "/v1/messages" ? "anthropic" : "openai"
    if (provider === "openai" && request.url !== "/v1/chat/completions")
      throw new TypeError("Unexpected wire protocol route")
    const messages = z
      .object({
        messages: z.array(
          z.object({
            content: z.union([
              z.string(),
              z.array(z.object({ type: z.string(), text: z.string().optional() })),
            ]),
          }),
        ),
      })
      .parse(wireRequest)
    const last = messages.messages.at(-1)?.content
    const prompt =
      typeof last === "string" ? last : (last?.map((part) => part.text ?? "").join("\n") ?? "")
    const outline = /Outline: (\{.*\}) Evidence:/s.exec(prompt)
    const sectionId = outline
      ? (z
          .object({ sections: z.array(z.object({ id: z.string() })) })
          .parse(JSON.parse(outline[1] ?? "")).sections[0]?.id ?? null)
      : null
    const fault = options?.fault?.() ?? selectedFault
    const metric = { bodyBytes: body.length, sectionId, fault, provider }
    metrics.push(metric)
    options?.onRequest?.(metric)
    if (fault === "hold") {
      held.add(response)
      response.once("close", () => held.delete(response))
      return
    }
    const text =
      fault === "malformed-output"
        ? "not-json"
        : JSON.stringify(productionWireReply(prompt, fault, provider))
    response.writeHead(200, { "content-type": "application/json" })
    response.end(
      JSON.stringify(
        provider === "anthropic"
          ? {
              id: "msg-matrix",
              type: "message",
              role: "assistant",
              model: "claude-sonnet-4-6",
              content: [{ type: "text", text }],
              stop_reason: "end_turn",
              usage: { input_tokens: 8, output_tokens: 4 },
            }
          : {
              id: "chatcmpl-manual",
              object: "chat.completion",
              created: 1,
              model: "gpt-4.1-mini",
              choices: [
                { index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" },
              ],
              usage: { prompt_tokens: 8, completion_tokens: 4 },
            },
      ),
    )
  })
  server.listen(options?.port ?? 0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new TypeError("Missing wire address")
  return {
    requests,
    metrics,
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    setFault: (fault: WireFault) => {
      selectedFault = fault
    },
    releaseHeld: () => {
      for (const response of held) response.destroy()
    },
    close: () => {
      for (const response of held) response.destroy()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
