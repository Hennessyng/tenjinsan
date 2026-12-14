import { parentPort, workerData } from "node:worker_threads"
import { BlockId, Digest, ResourcePath } from "@reading-studio/contracts"
import { z } from "zod"
import { buildIndex, Index, passages } from "./prose-search.ts"
import { limits } from "./sparse-context.ts"

const input = z
  .object({
    identity: Digest,
    blocks: z.array(z.object({ text: z.string(), blockId: BlockId, resourcePath: ResourcePath })),
    cached: z.unknown(),
  })
  .parse(workerData)
const rows = passages(input.blocks, input.identity)
if (!rows) parentPort?.postMessage(null)
else {
  const cached = Index.safeParse(input.cached)
  const reused =
    cached.success &&
    cached.data.length === rows.length &&
    cached.data.every((doc, i) => doc.id === rows[i]?.id)
  const index = reused ? cached.data : buildIndex(rows)
  const payload = index && !reused ? JSON.stringify(index) : null
  const limited = !index || (payload && Buffer.byteLength(payload) > limits.bytes)
  parentPort?.postMessage(limited ? null : { rows, index, payload })
}
