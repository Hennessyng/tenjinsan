import type { StorageContext } from "./database.ts"

export function recoveryPending(context: StorageContext, setupId: string) {
  return Boolean(
    context.sqlite
      .prepare(
        `SELECT 1 FROM setup_revisions s JOIN normalization_revisions n
         ON n.edition_id=s.edition_id AND n.id=s.normalization_revision_id
         WHERE s.id=? AND (n.id GLOB 'recovery-pending-*' OR EXISTS (
           SELECT 1 FROM normalization_revisions r WHERE r.edition_id=n.edition_id
           AND r.id GLOB 'recovery-pending-*' AND r.rowid>n.rowid))`,
      )
      .get(setupId),
  )
}
