import { z } from "zod"
import { Artifact } from "./artifacts.ts"
import { ExportUi } from "./export-ui.ts"
import { JobId, PublicationRevisionId, Text, Timestamp } from "./primitives.ts"
import { PublicationRevision } from "./publication.ts"
import { EvidenceView } from "./review.ts"

// Bump when either output's composition, validation or rendering changes.
export const PUBLICATION_RENDERER = "html-print-pdf-numbered-sources-5"
export { DEFAULT_EXPORT_UI, ExportUi } from "./export-ui.ts"
export const PublicationSnapshot = z
  .strictObject({
    publication: PublicationRevision,
    evidence: EvidenceView,
    exportUi: ExportUi.optional(),
  })
  .refine(
    ({ publication, evidence }) =>
      evidence.ready &&
      publication.lessonRevisionId === evidence.draft.lessonRevisionId &&
      publication.projectionHash === evidence.draft.projectionHash &&
      publication.approval.evidenceReportHash === evidence.reportHash &&
      JSON.stringify(publication.privacyReview) === JSON.stringify(evidence.privacy),
    "publication requires the exact ready review",
  )
  .readonly()
export type PublicationSnapshot = z.infer<typeof PublicationSnapshot>

const output = {
  id: JobId,
  publicationId: PublicationRevisionId,
  format: z.enum(["html", "pdf"]),
  exportUi: ExportUi.optional(),
}
export const PublicationOutput = z
  .discriminatedUnion("state", [
    z.strictObject({
      ...output,
      state: z.literal("queued"),
      expiresAt: z.null(),
      error: z.null(),
      artifact: z.null(),
    }),
    z.strictObject({
      ...output,
      state: z.literal("running"),
      owner: z.strictObject({ worker: z.uuid(), admission: z.uuid() }).optional(),
      expiresAt: Timestamp,
      error: z.null(),
      artifact: z.null(),
    }),
    z.strictObject({
      ...output,
      state: z.literal("released"),
      expiresAt: Timestamp,
      error: z.null(),
      artifact: Artifact,
    }),
    z.strictObject({
      ...output,
      state: z.literal("failed"),
      expiresAt: Timestamp.nullable(),
      error: Text,
      artifact: z.null(),
    }),
  ])
  .readonly()
export type PublicationOutput = z.infer<typeof PublicationOutput>
