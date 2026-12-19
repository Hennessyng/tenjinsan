import { contentDigest, Digest, subscriptionDestination } from "@reading-studio/contracts"
import type { Storage } from "@reading-studio/storage"
import { z } from "zod"
import { inspect, inspected } from "./managed.ts"
import { exportSentenceImage, extractDiagram, imagePin, shapePin, type Trial } from "./picture.ts"

const blocked = { outcome: "blocked" } as const
const mode = "--one-app-start-accept-native-retries"
const modelId = z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/u)
const sentenceMode = "--sentence-once-accept-native-retries"
export const instruction = "Describe this image in one short sentence."
const consent = z.tuple([z.enum([mode, sentenceMode]), modelId, Digest])
export type Snapshot = {
  readonly model: string
  readonly binding: string
  readonly trial?: Trial
}
export type Connection = Pick<Storage, "subscriptionLogin" | "subscriptionConnections"> & {
  readonly installation: string
}

export function readiness(
  storage: Connection,
  model: string,
  trial: Trial = "graph",
): Snapshot | null {
  const { installation } = storage
  if (!modelId.safeParse(model).success) return null
  const provider = "chatgpt-subscription"
  const state = storage.subscriptionLogin.status(installation)
  const destination = subscriptionDestination(provider, installation, state)
  if (
    destination?.executionPolicy !== "tool-managed-v1" ||
    !storage.subscriptionLogin.canDispatch(installation) ||
    storage.subscriptionConnections.revision(installation, provider) !==
      destination.connectionRevision ||
    !state.models.some((entry) => entry.model === model)
  )
    return null
  if (trial === "sentence") {
    const binding = contentDigest(
      JSON.stringify([sentenceMode, shapePin, instruction, inspected, destination, model]),
    )
    return { model, binding, trial }
  }
  const binding = contentDigest(JSON.stringify([mode, imagePin, inspected, destination, model]))
  return { model, binding } as const
}

export async function launch(
  args: readonly string[],
  send?: (snapshot: Snapshot) => Promise<{ readonly outcome: string }>,
) {
  if (args.length === 1 && args[0] === "--approved-once")
    return { outcome: "retry-control-unavailable" } as const
  const approved = consent.safeParse(args)
  if (approved.success && send) {
    const [action, model, binding] = approved.data
    if (action === sentenceMode) return send({ model, binding, trial: "sentence" })
    return send({ model, binding })
  }
  if (args.length === 2 && args[0] === "--sentence-readiness" && args[1])
    return inspect(args[1], readiness, "sentence")
  if (args.length === 2 && args[0] === "--readiness" && args[1]) return inspect(args[1], readiness)
  if (args.length !== 1) return blocked
  if (args[0] === "--export-sentence-image") return exportSentenceImage()
  if (args[0] === "--offline") {
    const image = await extractDiagram()
    return image ? { outcome: "extracted", imageDigest: image.imageDigest } : blocked
  }
  return blocked
}
