import { createHash } from "node:crypto"
import { z } from "zod"
import { BlockId, Digest, ResourcePath, Text } from "./primitives.ts"
import type { NormalizationRevision } from "./source.ts"

export function normalizedSpineHash(normalization: NormalizationRevision) {
  const eligible = normalization.resources.filter(
    (resource) =>
      resource.status === "included" ||
      !["non-text", "missing-resource", "outside-spine"].includes(resource.reason),
  )
  return epubSpineHash(normalization.editionHash, eligible)
}

// Frame each resource, not each block: projection can split a long block at a scalar boundary.
export function epubTextHash(
  editionHash: Digest,
  chapters: readonly {
    readonly path: string
    readonly blocks: readonly { readonly text: string }[]
  }[],
) {
  const hash = createHash("sha256").update(editionHash)
  for (const chapter of chapters) {
    const text = createHash("sha256")
    for (const block of chapter.blocks) text.update(block.text, "utf16le")
    hash.update(JSON.stringify([chapter.path, text.digest("hex")]))
  }
  return Digest.parse(hash.digest("hex"))
}

export function epubSpineHash(
  editionHash: Digest,
  entries: readonly { readonly path: string; readonly role: "main-chapter" | "supplementary" }[],
) {
  return contentDigest(JSON.stringify([editionHash, entries.map(({ path, role }) => [path, role])]))
}

export const BlockIdentityInput = z
  .strictObject({
    editionHash: Digest,
    normalizerVersion: Text,
    resourcePath: ResourcePath,
    blockIdentity: Text,
  })
  .readonly()
export type BlockIdentityInput = z.infer<typeof BlockIdentityInput>

export function stableBlockId(input: BlockIdentityInput): z.infer<typeof BlockId> {
  return BlockId.parse(
    createHash("sha256")
      .update(
        JSON.stringify([
          input.editionHash,
          input.normalizerVersion,
          input.resourcePath,
          input.blockIdentity,
        ]),
      )
      .digest("hex"),
  )
}

export function contentDigest(canonicalContent: string): Digest {
  return Digest.parse(createHash("sha256").update(canonicalContent).digest("hex"))
}
