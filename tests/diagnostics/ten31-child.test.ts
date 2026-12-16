import { contentDigest } from "@reading-studio/contracts"
import { expect, it } from "vitest"
import {
  Child,
  checkedChild,
  completeChild,
  escapedBytes,
  receiptId,
  reduceEvidence,
} from "./ten31-child.ts"
import { buildTree } from "./ten31-tree.ts"

const ref = contentDigest("local-range")
const omissions = contentDigest("unresolved")
const evidence = {
  citations: [{ ref, first: 0, count: 1 }],
  qualifications: [{ kind: "uncertainty" as const, text: '条件「雨」\\"', ref }],
  omissions,
}
const payload = completeChild(evidence)

it("charges the entire twice-serialized child, not just its summary", () => {
  expect(escapedBytes(payload)).toBe(6000)
  expect(Child.safeParse({ ...payload, summary: `${payload.summary}a` }).success).toBe(false)
  for (const text of [
    "森".repeat(2000),
    '"'.repeat(1499),
    "\\".repeat(1499),
    "\n".repeat(2000),
    "\ud800",
    " ",
  ]) {
    expect(() => completeChild(evidence, text)).toThrow()
    expect(() =>
      completeChild({ ...evidence, qualifications: [{ kind: "qualification", text, ref }] }, "x"),
    ).toThrow()
  }
  expect(() => Child.parse({ ...payload, extra: 1 })).toThrow()
})

it("rejects changes to qualification type, wording, omission identity, coverage or support", () => {
  for (const delta of [
    { qualifications: [] },
    { qualifications: [{ kind: "uncertainty", text: "changed", ref }] },
    { qualifications: [{ ...evidence.qualifications[0], kind: "qualification" }] },
    { citations: [] },
    { citations: [{ ref, first: 1, count: 1 }] },
    { citations: [{ ref: omissions, first: 0, count: 1 }] },
    { omissions: ref },
  ])
    expect(() => checkedChild({ ...payload, summary: "x", ...delta }, evidence)).toThrow()
  const child = { id: receiptId(0, 1, payload), first: 0, count: 1, payload }
  expect(() => reduceEvidence([child, child], omissions)).toThrow()
  expect(() =>
    reduceEvidence([{ ...child, id: receiptId(0, 2, payload), count: 2 }], omissions),
  ).toThrow()
  const forged: Child = {
    ...payload,
    summary: "x",
    citations: [{ ref: omissions, first: 0, count: 1 }],
    qualifications: [{ kind: "qualification", text: "replaced", ref: omissions }],
  }
  const source = [{ block: 0, start: 0, end: 4 }]
  const leaf = buildTree({ binding: ref, source, windows: [source], omissions: [] }).nodes[0]
  if (!leaf) throw new Error("missing leaf")
  expect(() =>
    reduceEvidence(
      [{ ...leaf, payload: { ...forged, omissions: leaf.payload.omissions } }],
      leaf.payload.omissions,
    ),
  ).toThrow()
})

it("measures both verification requests for each of four batches and resolves every inherited restriction", () => {
  const source = Array.from({ length: 74 }, (_, block) => ({ block, start: 0, end: 1 }))
  const tree = buildTree({
    source,
    windows: source.map((r) => [r]),
    binding: ref,
    omissions: [omissions],
  })
  const reductions = tree.nodes.filter((n) => n.children.length)
  expect(reductions).toHaveLength(37)
  for (const node of reductions) {
    expect(node.checks).toHaveLength(8)
    expect(new Set(node.checks.map((c) => c.id)).size).toBe(8)
    expect(node.checks.every((c) => c.bytes + tree.repair <= 32000)).toBe(true)
    expect(node.payload.citations.map((c) => c.ref)).toEqual(node.children)
    expect(node.payload.qualifications.map((q) => q.ref)).toEqual(node.children)
  }
  expect(tree.resolvedQualifications).toBe(74)
  for (const node of reductions) {
    expect(node.checks.every((c) => c.repairBytes > c.bytes && c.repairBytes <= 32000)).toBe(true)
  }
})
