import { contentDigest, Digest, NormalizationRevisionId } from "@reading-studio/contracts"
import { MAX_PROVIDER_REQUEST_BYTES } from "@reading-studio/providers"
import { z } from "zod"

const count = z.number().int().nonnegative().max(1_000_000)
const envelope = z.strictObject({
  bytes: count.positive(),
  inputTokens: count.nullable(),
  outputTokens: count.positive().nullable(),
})
const companion = z.enum([
  "graph",
  "followUps",
  "brief",
  "outline",
  "reread",
  "lessonGlossary",
  "visualCheck",
  "additional",
])
const frame = z.string().min(1).max(65536)
const Journey = z.strictObject({
  expected: Digest.optional(),
  imageInputs: z
    .array(z.strictObject({ frame, asset: Digest, revision: NormalizationRevisionId }))
    .max(256)
    .optional(),
  repairs: z
    .array(z.strictObject({ stage: z.string().max(64), call: count.positive(), frame }))
    .max(256)
    .optional(),
  packed: count.positive(),
  reading: z.array(envelope).optional(),
  sections: count.positive(),
  images: count,
  followUps: count,
  recovery: envelope.nullable(),
  validation: envelope.nullable(),
  companion: z.partialRecord(companion, envelope).optional(),
  additional: count.optional(),
  sharedCap: count.nullable(),
  prior: z.strictObject({
    probe: count,
    recovery: count,
    checks: count,
    other: count,
    uncertain: count,
  }),
})

export function sizeJourney(value: unknown) {
  const { expected, ...input } = Journey.parse(value)
  const identity = contentDigest(JSON.stringify(["offline-sizing-2", input]))
  const { prior, packed, images, sections } = input
  const used = Object.values(prior).reduce((sum, n) => sum + n, 0)
  const cap = Math.min(64, input.sharedCap ?? 64)
  const remaining = Math.max(0, cap - used)
  const counts = {
    graph: 1,
    followUps: input.followUps,
    brief: 1,
    outline: 1,
    reread: sections,
    lessonGlossary: sections,
    visualCheck: sections,
    additional: input.additional ?? 0,
  }
  const unknown = ["live-certificate", "transport", "repair-envelopes", "local-resources"]
  if (prior.uncertain) unknown.push("prior-terminal")
  if (input.sharedCap === null) unknown.push("shared-cap")
  if (images) unknown.push("image-protocol", "accepted-representation")
  const oversized: string[] = []
  if (expected && expected !== identity) unknown.push("changed-plan")
  if ((input.imageInputs?.length ?? 0) !== images) unknown.push("image-inputs")
  for (const [index, item] of input.imageInputs?.entries() ?? []) {
    if (Buffer.byteLength(item.frame) > MAX_PROVIDER_REQUEST_BYTES)
      oversized.push(`image:${index + 1}`)
  }
  const report = (stage: string, calls: number, sample?: z.infer<typeof envelope> | null) => {
    if (calls && (!sample || sample.inputTokens === null || sample.outputTokens === null))
      unknown.push(stage)
    if (calls && sample && sample.bytes > MAX_PROVIDER_REQUEST_BYTES) oversized.push(stage)
    return { stage, calls, attempts: 2 * calls, sample: sample ?? null }
  }
  const later = companion.options.map((name) => report(name, counts[name], input.companion?.[name]))
  if (input.reading && input.reading.length !== packed) throw new RangeError("Incomplete reading")
  const stages = [
    report("recovery", images, input.recovery),
    report("validation", images, input.validation),
    ...(input.reading?.map((sample, i) => report(`reading-${i + 1}`, 1, sample)) ?? [
      report("packed", packed),
    ]),
    ...later,
  ]
  const laterAttempts = later.reduce((sum, row) => sum + row.attempts, 0)
  const repairs = new Map<string, number>()
  for (const repair of input.repairs ?? []) {
    const stage = stages.find((row) => row.stage === repair.stage)
    const key = `repair:${repair.stage}:${repair.call}`
    if (!stage || repair.call > stage.calls || repairs.has(key))
      throw new RangeError("Invalid repair binding")
    const bytes = Buffer.byteLength(repair.frame)
    repairs.set(key, bytes)
    if (bytes > MAX_PROVIDER_REQUEST_BYTES) oversized.push(key)
  }
  const missingRepairs = stages.reduce((sum, row) => sum + row.calls, 0) - repairs.size
  const reserved = 4 * images + 2 * packed + Math.max(12, laterAttempts)
  return {
    admission: false,
    identity,
    missingRepairs,
    repairBytes: Object.fromEntries(repairs),
    prior,
    used,
    remaining,
    stages,
    reserved,
    shortfall: Math.max(0, used + reserved - cap),
    oversized,
    unknown,
  } as const
}
