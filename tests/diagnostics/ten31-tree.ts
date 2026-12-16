import { contentDigest, type Digest } from "@reading-studio/contracts"
import {
  OfflineReceipts,
  type OfflineRun,
  OfflineStop,
} from "../../packages/storage/src/offline-receipts.ts"
import {
  type Child,
  checkedChild,
  completeChild,
  inheritedEvidence,
  protocol,
  receiptId,
  reduceEvidence,
  repairRoom,
  version,
} from "./ten31-child.ts"

export { repairRoom }

const width = 3
const hash = (value: unknown) => contentDigest(JSON.stringify(value))
type Range = { readonly block: number; readonly start: number; readonly end: number }
export type TreeInput = {
  readonly binding: Digest
  readonly source: readonly Range[]
  readonly windows: readonly (readonly Range[])[]
  readonly omissions: readonly string[]
  readonly summary?: string
}
type Branch = {
  id: Digest
  children: Digest[]
  count: number
  first: number
  level: number
  bytes: number
  repairBytes: number
  payload: Child
  support: Digest | null
  omission: Digest | null
  checkBytes: number
  checks: ReturnType<typeof reduceEvidence>["checks"]
}

function coverage({ source, windows }: TreeInput) {
  if (!source.length || !windows.length || windows.length > 128 || windows.some((w) => !w.length))
    throw new Error("Invalid partition")
  if (
    source.some(
      (r, i) => r.block !== i || r.start !== 0 || !Number.isSafeInteger(r.end) || r.end <= 0,
    )
  )
    throw new Error("Invalid source")
  let block = 0,
    start = 0
  for (const range of windows.flat()) {
    const original = source[block]
    if (
      !original ||
      range.block !== block ||
      range.start !== start ||
      !Number.isSafeInteger(range.end) ||
      range.end <= start ||
      range.end > original.end
    )
      throw new Error("Foreign or missing range")
    start = range.end
    if (start === original.end) {
      block++
      start = 0
    }
  }
  if (block !== source.length) throw new Error("Incomplete coverage")
}

export function buildTree(input: TreeInput) {
  coverage(input)
  const binding = hash([protocol, width, input])
  const omissions = hash(input.omissions)
  const nodes: Branch[] = []
  let cursor = 0
  let frontier = input.windows.map((ranges): Branch => {
    const first = cursor
    cursor += ranges.length
    const ref = hash([binding, first, ranges])
    const payload = completeChild(
      {
        citations: [{ ref, first, count: ranges.length }],
        qualifications: [{ kind: "uncertainty", text: '未確認「例外」"\\', ref }],
        omissions,
      },
      input.summary,
    )
    return {
      id: receiptId(first, ranges.length, payload),
      payload,
      support: null,
      omission: null,
      checkBytes: 0,
      checks: [],
      children: [],
      first,
      count: ranges.length,
      level: 0,
      bytes: 0,
      repairBytes: 0,
    }
  })
  nodes.push(...frontier)
  let levels = 0,
    peak = 0
  do {
    levels++
    const next: Branch[] = []
    for (let i = 0; i < frontier.length; i += width) {
      const group = frontier.slice(i, i + width)
      const head = group[0]
      if (!head) throw new Error("Empty branch")
      if (group.length === 1 && frontier.length > 1) {
        next.push(head)
        continue
      }
      const children = group.map((c) => c.id)
      const count = group.reduce((sum, c) => sum + c.count, 0)
      const measured = reduceEvidence(group, omissions, input.summary)
      peak = Math.max(peak, measured.bytes, measured.checkBytes)
      const node = {
        id: receiptId(head.first, count, measured.payload),
        children,
        count,
        first: head.first,
        level: levels,
        ...measured,
      }
      next.push(node)
      nodes.push(node)
    }
    frontier = next
  } while (frontier.length > 1)
  const root = frontier[0]
  if (!root || root.count !== cursor || root.first !== 0 || nodes.length > 255 || levels > 5)
    throw new Error("Invalid root")
  const resolvedQualifications = resolveLineage(nodes, input, binding)
  return {
    version,
    resolvedQualifications,
    binding,
    nodes,
    levels,
    peak,
    repair: repairRoom,
    root: root.id,
    rootBytes: root.bytes,
    dispatch: false,
  }
}

function resolveLineage(nodes: Branch[], input: TreeInput, binding: Digest) {
  const remaining = new Map(nodes.map((n) => [n.id, n]))
  let index = 0
  const walk = (node: Branch): number => {
    if (!remaining.delete(node.id)) throw new OfflineStop("corrupt")
    if (node.level === 0) {
      const ranges = input.windows[index++]
      const ref = hash([binding, node.first, ranges])
      if (
        !ranges ||
        ranges.length !== node.count ||
        node.id !== receiptId(node.first, node.count, node.payload) ||
        node.payload.citations[0]?.ref !== ref ||
        node.payload.qualifications.some((q) => q.ref !== ref)
      )
        throw new OfflineStop("corrupt")
      return node.payload.qualifications.length
    }
    const children = node.children.map((id) => {
      const child = remaining.get(id)
      if (!child) throw new OfflineStop("corrupt")
      return child
    })
    checkedChild(node.payload, inheritedEvidence(children, hash(input.omissions)))
    return children.reduce((sum, c) => sum + walk(c), 0)
  }
  const root = nodes.at(-1)
  if (!root) throw new OfflineStop("corrupt")
  const count = walk(root)
  if (remaining.size || index !== input.windows.length) throw new OfflineStop("corrupt")
  return count
}

export async function executeTree(
  input: TreeInput,
  tree: ReturnType<typeof buildTree>,
  run: OfflineRun,
) {
  const expected = buildTree(input)
  if (JSON.stringify(tree) !== JSON.stringify(expected)) throw new OfflineStop("corrupt")
  const journal = new OfflineReceipts(run)
  let created = 0
  try {
    journal.bind(expected.binding, expected.nodes.length)
    const pending = new Map<Digest, Branch>()
    for (const node of expected.nodes) {
      let start = node.first
      const group: Branch[] = []
      for (const id of node.children) {
        const child = pending.get(id)
        if (!child || child.first !== start) throw new OfflineStop("corrupt")
        start += child.count
        group.push(child)
        pending.delete(id)
      }
      if (node.children.length && start !== node.first + node.count)
        throw new OfflineStop("corrupt")
      if (group.length) {
        checkedChild(node.payload, inheritedEvidence(group, hash(input.omissions)))
        if (!node.support || !node.omission || node.support === node.omission)
          throw new OfflineStop("corrupt")
      }
      const receipt = await journal.next(node.id, () => {
        created++
        return node
      })
      if (JSON.stringify(receipt) !== JSON.stringify(node)) throw new OfflineStop("corrupt")
      pending.set(node.id, node)
    }
    if (pending.size !== 1 || !pending.has(expected.root)) throw new OfflineStop("corrupt")
    return { complete: true, created }
  } catch (error) {
    if (error instanceof OfflineStop && error.reason === "paused")
      return { complete: false, created }
    throw error
  } finally {
    journal.close()
  }
}
