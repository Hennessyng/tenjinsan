import {
  BATCHED_VERIFICATION_VERSION,
  epubTextHash,
  type NormalizationRevision,
  normalizedSpineHash,
  type StudySetupRevision,
} from "@reading-studio/contracts"
import type { SourceRepository } from "@reading-studio/storage"

export function matchesDeclaredResources(
  sources: SourceRepository,
  setup: StudySetupRevision,
  normalization: NormalizationRevision,
  mode: "existing-grant" | "require-proof" = "require-proof",
) {
  if (
    setup.analysis.purpose ||
    setup.analysis.processing?.synthesisVersion !== BATCHED_VERIFICATION_VERSION
  )
    return true
  const edition = sources.getEdition(setup.editionId)
  if (!edition) return false
  if (edition.format !== "epub" && !normalization.parserVersion.startsWith("epub-")) return true
  if (edition.originalHash !== normalization.editionHash) return false
  const proof =
    edition.epubSpineHash && edition.epubTextHash ? edition : sources.epubRecheck(normalization.id)
  if (!proof) return mode === "existing-grant"
  const included = normalization.resources.filter((resource) => resource.status === "included")
  return (
    proof.epubSpineHash === normalizedSpineHash(normalization) &&
    proof.epubTextHash === epubTextHash(edition.originalHash, included)
  )
}
