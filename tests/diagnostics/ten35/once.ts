import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  assertNever,
  contentDigest,
  sameSubscriptionDestination,
  subscriptionDestination,
} from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import type { LocalToolSession } from "@reading-studio/storage"
import { z } from "zod"
import {
  Item,
  Phase,
  Started,
  Terminal,
} from "../../../packages/providers/src/local-codex-schema.ts"
import { agrees } from "./example-key.ts"
import { outputSchema, parseAnswer } from "./frames.ts"
import { type Connection, instruction, launch, readiness, type Snapshot } from "./launch.ts"
import { managed, marker } from "./managed.ts"
import { extractDiagram, type Trial } from "./picture.ts"

const unsupported = { outcome: "unsupported" } as const
const unknown = { outcome: "unknown" } as const
const graphPrompt =
  "Describe only what you see in the image. Return one short JSON object: labels (array of exact labels), arrows (array of [tail,head] label pairs), isolated (array of unconnected labels), uncertain (boolean). Use empty arrays where absent. Do not guess."

function collect(rpc: LocalToolSession["rpc"], thread: string, trial: Trial) {
  let complete: (value: z.infer<typeof Terminal>) => void
  const finished = new Promise<z.infer<typeof Terminal>>((resolve) => {
    complete = resolve
  })
  let answer: z.infer<typeof Item> | undefined
  let invalid = false
  const reject = () => {
    invalid = true
    rpc.stop()
  }
  let bytes = 0
  const unsubscribe = rpc.subscribe((method, raw) => {
    bytes += Buffer.byteLength(JSON.stringify({ method, raw }))
    if (bytes > 128000 || method === "thread/environment/connected" || method === "error") {
      reject()
      return
    }
    if (method !== "item/completed" && method !== "turn/completed" && method !== "item/started")
      return
    if (!z.object({ threadId: z.literal(thread) }).safeParse(raw).success) return reject()
    if (method === "turn/completed") {
      const terminal = Terminal.safeParse(raw)
      if (terminal.success) complete(terminal.data)
      else reject()
      return
    }
    const item = z.object({ item: z.object({ type: z.string() }) }).safeParse(raw).data
    if (!item || !["agentMessage", "reasoning", "userMessage"].includes(item.item.type))
      return reject()
    if (method !== "item/completed" || item.item.type !== "agentMessage") return
    const message = Item.safeParse(raw).data
    if (!message) return reject()
    const phase = Phase.safeParse(message.item.phase)
    if (!phase.success) return reject()
    const value = phase.data
    switch (value) {
      case "commentary":
      case "partial_answer":
        return
      case "final_answer":
      case null:
      case undefined:
        break
      default:
        return assertNever(value)
    }
    if (answer || message.item.text.length > 512) return reject()
    answer = message
  })
  return {
    unsubscribe,
    async result(id: string) {
      const terminal = await Promise.race([finished, rpc.closed.then(() => null)])
      if (invalid || !terminal || terminal.turn.id !== id || rpc.clientRequestRejected)
        return unknown
      if (terminal.turn.status !== "completed" || terminal.turn.error) return unsupported
      if (answer?.turnId !== id) return unknown
      if (trial === "sentence") {
        const sentence = answer.item.text
        if (!sentence.trim() || sentence.length > 320 || /[\p{C}\p{Zl}\p{Zp}]/u.test(sentence))
          return unknown
        return { outcome: "compare", sentence, nativeRetries: "possible" } as const
      }
      const reading = parseAnswer(answer.item.text, "interpret")
      if (!reading || reading.data.uncertain) return unknown
      if (!agrees(reading.data)) return { outcome: "wrong" } as const
      const arrows = reading.data.arrows.map(([from, to]) => `${from} points to ${to}`).sort()
      const summary = `${arrows.join("; ")}. ${reading.data.isolated.join()} is isolated.`
      return { outcome: "match", summary } as const
    },
  }
}

export async function observeOnce(storage: Connection, root: string, approved: Snapshot) {
  const { model, trial = "graph" } = approved
  const snapshot = readiness(storage, model, trial)
  if (!snapshot || snapshot.binding !== approved.binding)
    return { outcome: "stale-selection" } as const
  try {
    mkdirSync(marker(root, trial), { mode: 0o700 })
    const directory = openSync(root, "r")
    try {
      fsyncSync(directory)
    } finally {
      closeSync(directory)
    }
  } catch (error) {
    if (z.object({ code: z.literal("EEXIST") }).safeParse(error).success)
      return { outcome: "already-used" } as const
    throw error
  }
  let sent = false
  try {
    const image = await extractDiagram(trial)
    const prompt = trial === "sentence" ? instruction : graphPrompt
    const { installation } = storage
    const login = storage.subscriptionLogin
    if (!image || !installation || !login.canDispatch(installation)) return unsupported
    const provider = "chatgpt-subscription"
    const current = login.status(installation)
    const expected = subscriptionDestination(provider, installation, current)
    if (expected?.executionPolicy !== "tool-managed-v1") return unsupported
    const binding = contentDigest(JSON.stringify([expected, model, image.imageDigest, prompt]))
    const execute = async ({ rpc, state }: LocalToolSession) => {
      const valid = () =>
        readiness(storage, model, trial)?.binding === snapshot.binding &&
        rpc.profileAllowed() &&
        !rpc.clientRequestRejected &&
        storage.subscriptionConnections.revision(installation, provider) ===
          expected.connectionRevision &&
        sameSubscriptionDestination(
          subscriptionDestination(provider, installation, state) ?? undefined,
          expected,
        ) &&
        state.models.some((entry) => entry.model === model)
      if (!valid() || sent) return unsupported
      const mcp = await rpc.request("mcpServerStatus/list", {})
      if (!z.object({ data: z.tuple([]), nextCursor: z.null() }).safeParse(mcp).success)
        return unsupported
      const thread = rpc.prepareRequest(
        "thread/start",
        {
          model,
          modelProvider: "openai",
          allowProviderModelFallback: false,
          ephemeral: true,
          cwd: rpc.cwd,
          runtimeWorkspaceRoots: [rpc.cwd],
          environments: [],
          dynamicTools: [],
          selectedCapabilityRoots: [],
          approvalPolicy: "never",
          sandbox: "read-only",
          baseInstructions: "Use only the supplied image. No tools or outside context.",
          developerInstructions: "",
          config: {
            project_doc_max_bytes: 0,
            web_search: "disabled",
            "features.shell_tool": false,
            "features.memory_tool": false,
            "features.view_image": false,
            "features.multi_agent": false,
          },
        },
        binding,
      )
      const stop = rpc.subscribe((method) => {
        if (method === "thread/environment/connected") rpc.stop()
      })
      const started = Started.parse(
        await rpc.requestPrepared(thread, 30000, {
          maxBytes: MAX_PROVIDER_REQUEST_BYTES,
          expectedBinding: binding,
        }),
      )
      stop()
      if (
        !valid() ||
        started.model !== model ||
        started.modelProvider !== "openai" ||
        started.cwd !== rpc.cwd ||
        started.instructionSources.length ||
        !started.thread.id
      )
        return unsupported
      const turn = rpc.prepareRequest(
        "turn/start",
        {
          threadId: started.thread.id,
          model,
          ...(trial === "graph" ? { outputSchema } : {}),
          environments: [],
          input: [
            { type: "text", text: prompt, text_elements: [] },
            { type: "image", url: `data:image/png;base64,${image.png}` },
          ],
        },
        binding,
      )
      const frameBytes = thread.bytes + turn.bytes
      if (frameBytes > MAX_PROVIDER_REQUEST_BYTES) return unsupported
      const observer = collect(rpc, started.thread.id, trial)
      const timer = setTimeout(() => rpc.stop(), 90000)
      try {
        sent = true
        const response = await rpc.requestPrepared(turn, 90000, {
          maxBytes: MAX_PROVIDER_REQUEST_BYTES - thread.bytes,
          expectedBinding: binding,
        })
        const {
          turn: { id },
        } = z.object({ turn: z.object({ id: z.string().min(1) }) }).parse(response)
        const result = await observer.result(id)
        if (!valid()) return unknown
        if (result.outcome === "compare") {
          writeFileSync(join(marker(root, trial), "answer.txt"), result.sentence, {
            flag: "wx",
            mode: 0o600,
            flush: true,
          })
        }
        return { ...result, frameBytes, imageDigest: image.imageDigest }
      } finally {
        clearTimeout(timer)
        observer.unsubscribe()
      }
    }
    return await login.withSession(installation, execute, !import.meta.main)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return sent ? unknown : unsupported
  }
}

if (import.meta.main) {
  const result = await launch(process.argv.slice(2), (approved) =>
    managed(false, (storage, root) => observeOnce(storage, root, approved), approved.trial),
  ).catch(() => ({ outcome: "blocked" }))
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (!["compare", "match", "extracted", "ready"].includes(result.outcome)) process.exitCode = 1
}
