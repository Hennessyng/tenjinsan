import { once } from "node:events"
import { createServer } from "node:http"
import { afterEach, expect, it } from "vitest"
import { z } from "zod"
import { ProviderAdapter, ProviderError } from "../src/adapter.ts"

const servers: ReturnType<typeof createServer>[] = []
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  )
})
const schema = z.strictObject({ answer: z.string() })
const settings = {
  temperature: 0,
  topP: 1,
  seed: null,
  reasoningEffort: "default",
  maxOutputTokens: 128,
} as const
async function wire(status: number, body: unknown) {
  const requests: unknown[] = []
  const calls: string[] = []
  const server = createServer(async (request, response) => {
    calls.push(`${request.method} ${request.url}`)
    if (request.method === "GET") {
      response.setHeader("content-type", "application/json")
      response.end(
        JSON.stringify({
          data: [
            {
              id: "openai/gpt-4.1-mini",
              name: "Fixture",
              supported_parameters: ["structured_outputs"],
            },
          ],
        }),
      )
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    response.writeHead(status, { "content-type": "application/json" })
    response.end(JSON.stringify(body))
  })
  servers.push(server)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new TypeError("Missing wire address")
  return { requests, calls, baseURL: `http://127.0.0.1:${address.port}/v1` }
}
for (const provider of ["openrouter", "anthropic"] as const) {
  const model = provider === "openrouter" ? "openai/gpt-4.1-mini" : "claude-sonnet-4-6"
  it(`${provider} keeps historical sizing local and measures additional UTF-8 source bytes`, async () => {
    // Given
    const fixture = await wire(
      200,
      provider === "openrouter"
        ? {
            id: "chatcmpl-measure",
            object: "chat.completion",
            created: 1,
            model,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: '{"answer":"ok"}' },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 8, completion_tokens: 4 },
          }
        : {
            id: "msg_measure",
            type: "message",
            role: "assistant",
            model,
            content: [{ type: "text", text: '{"answer":"ok"}' }],
            stop_reason: "end_turn",
            usage: { input_tokens: 8, output_tokens: 4 },
          },
    )
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "fixture-key",
      baseURL: fixture.baseURL,
    })
    const request = {
      model,
      settings,
      prompt: "Synthetic protocol fixture",
      schema: z.toJSONSchema(schema),
      signal: new AbortController().signal,
    }
    // When
    const [measured, extended] = await Promise.all([
      adapter.measure(request),
      adapter.measure({ ...request, prompt: `${request.prompt}日本🧭` }),
    ])
    // Then
    expect(extended - measured).toBe(Buffer.byteLength("日本🧭", "utf8"))
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.calls).toHaveLength(0)
  })
  it(`${provider} cannot execute even with credentials and a structured-output-capable wire`, async () => {
    // Given
    const fixture = await wire(
      200,
      provider === "openrouter"
        ? {
            id: "chatcmpl-fixture",
            object: "chat.completion",
            created: 1,
            model,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: '{"answer":"ok"}' },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 8, completion_tokens: 4 },
          }
        : {
            id: "msg_fixture",
            type: "message",
            role: "assistant",
            model,
            content: [{ type: "text", text: '{"answer":"ok"}' }],
            stop_reason: "end_turn",
            usage: { input_tokens: 8, output_tokens: 4 },
          },
    )
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "fixture-key",
      baseURL: fixture.baseURL,
    })
    // When
    const result = adapter.dispatch({
      model,
      settings,
      prompt: "Synthetic protocol fixture",
      schema: z.toJSONSchema(schema),
      signal: new AbortController().signal,
    })
    // Then
    await expect(result).rejects.toMatchObject({ code: "route-re-review-required" })
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.calls).toHaveLength(0)
  })
  it(`${provider} neither probes an ineligible route's quota nor retries it`, async () => {
    // Given
    const fixture = await wire(429, {
      error: { type: "rate_limit_error", message: "secret vendor detail" },
    })
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "fixture-key",
      baseURL: fixture.baseURL,
    })
    // When
    const result = adapter.dispatch({
      model,
      settings,
      prompt: "fixture",
      schema: z.toJSONSchema(schema),
      signal: new AbortController().signal,
    })
    // Then
    await expect(result).rejects.toMatchObject({ code: "route-re-review-required" })
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.calls).toHaveLength(0)
  })
  it(`${provider} refuses missing API credentials before dispatch`, () => {
    // Given / When / Then
    expect(() => new ProviderAdapter({ provider, apiKey: "" })).toThrow(ProviderError)
  })
  it(`${provider} refuses inference without using catalog lookup as execution authority`, async () => {
    // Given
    const fixture = await wire(200, {})
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "fixture-key",
      baseURL: fixture.baseURL,
    })
    // When / Then
    const result = adapter.dispatch({
      model: "unlisted-model",
      settings,
      prompt: "fixture",
      schema: z.toJSONSchema(schema),
      signal: new AbortController().signal,
    })
    await expect(result).rejects.toMatchObject({ code: "route-re-review-required" })
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.calls).toHaveLength(0)
  })
  it(`${provider} still rejects unsupported settings during local historical sizing`, async () => {
    // Given
    const fixture = await wire(200, {})
    const adapter = new ProviderAdapter({
      provider,
      apiKey: "fixture-key",
      baseURL: fixture.baseURL,
    })
    // When / Then
    await expect(
      adapter.measure({
        model,
        settings: { ...settings, seed: 1 },
        prompt: "fixture",
        schema: z.toJSONSchema(schema),
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: "unsupported-settings" })
    expect(fixture.requests).toHaveLength(0)
    expect(fixture.calls).toHaveLength(0)
  })
}
