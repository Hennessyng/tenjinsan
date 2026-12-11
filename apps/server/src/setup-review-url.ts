import type { StudySetupRevision } from "@reading-studio/contracts"

export function setupReviewUrl(setup: StudySetupRevision): string {
  const query = new URLSearchParams({ studyId: setup.studyId, editionId: setup.editionId })
  return `/sources/${encodeURIComponent(setup.analysis.normalizationRevisionId)}/setup?${query}`
}
