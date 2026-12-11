import { once } from "node:events"
import { createServer } from "node:http"
import { defaultSettings } from "@reading-studio/providers"
import { z } from "zod"
import { protocolOutput } from "./providers-wire.ts"
import { WholeBookAdapter } from "./whole-book-fixture.ts"

const Content = z.union([
  z.string(),
  z.array(z.object({ type: z.literal("text"), text: z.string() })),
])
const Body = z.object({ model: z.string(), messages: z.array(z.object({ content: Content })) })

export async function normalEntrypointWire() {
  const adapter = new WholeBookAdapter("supported", false, "anthropic")
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = Body.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")))
      const prompt = body.messages
        .flatMap((message) =>
          typeof message.content === "string"
            ? [message.content]
            : message.content.map((item) => item.text),
        )
        .join("\n")
      const receipt = await adapter.dispatch({
        model: body.model,
        prompt,
        settings: defaultSettings,
        schema: {},
        signal: new AbortController().signal,
      })
      if (receipt.kind !== "output") throw new TypeError("Synthetic output required")
      const reply = protocolOutput("anthropic", receipt.text)
      if (typeof reply === "string") throw new TypeError("Synthetic wire reply required")
      response.writeHead(reply.status, { "content-type": "application/json" })
      response.end(JSON.stringify(reply.body))
    } catch (error) {
      if (!(error instanceof Error)) throw error
      response.writeHead(500, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: { type: "api_error", message: error.name } }))
    }
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  if (!address || typeof address === "string") throw new TypeError("Missing synthetic listener")
  return {
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    requests: adapter.requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
