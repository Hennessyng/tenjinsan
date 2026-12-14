import { z } from "zod"
import { contentDigest } from "./identity.ts"
import { Digest, NormalizationRevisionId } from "./primitives.ts"
import { type NormalizationRevision, RecoveryAsset } from "./source.ts"

const scope = {
  revision: NormalizationRevisionId,
  original: Digest,
  asset: RecoveryAsset,
  region: z
    .strictObject({
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .readonly()
    .optional(),
  recipient: z.literal("synthetic-only"),
  decision: z.enum(["undecided", "declined", "revoked", "affirmed"]),
}
export const RecoverySelection = z
  .discriminatedUnion("stage", [
    z.strictObject({ ...scope, stage: z.literal("interpret"), category: z.literal("image") }),
    z.strictObject({
      ...scope,
      stage: z.literal("check"),
      parent: Digest.optional(),
      category: z.literal("candidate-with-image"),
      candidate: z
        .strictObject({
          kind: z.enum(["transcription", "visual-description"]),
          text: z.string().min(1).max(4096),
          writer: z.literal("fixture"),
        })
        .readonly(),
    }),
  ])
  .readonly()

export function recoveryReview(source: NormalizationRevision, input: unknown) {
  const result = RecoverySelection.safeParse(input)
  const blocked = { accepted: false, dispatch: false, version: "offline-recovery-1" } as const
  if (
    !result.success ||
    source.id !== result.data.revision ||
    source.editionHash !== result.data.original ||
    result.data.asset.state !== "unreviewed" ||
    JSON.stringify(source.assets?.[result.data.asset.order - 1]) !==
      JSON.stringify(result.data.asset)
  )
    return Object.freeze({ ...blocked, reason: "invalid-scope", selection: null })
  const selection = result.data
  const { region, asset } = selection
  if (
    (region &&
      (asset.state !== "unreviewed" ||
        !asset.dimensions ||
        region.x + region.width > asset.dimensions.width ||
        region.y + region.height > asset.dimensions.height)) ||
    (selection.stage === "check" && Boolean(selection.parent) !== Boolean(region))
  )
    return Object.freeze({ ...blocked, reason: "invalid-scope", selection: null })
  return Object.freeze({
    ...blocked,
    selection,
    identity: contentDigest(JSON.stringify([blocked.version, selection])),
    reason: selection.decision === "affirmed" ? "unsupported-route" : selection.decision,
  })
}
