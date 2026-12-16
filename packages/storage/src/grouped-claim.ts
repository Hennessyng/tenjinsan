import { BatchedVerificationState, contentDigest, type Job } from "@reading-studio/contracts"
import { z } from "zod"
import type { StorageContext } from "./database.ts"

const revision = z.object({
  cacheKey: z.string(),
  wholeBook: z.object({ batched: BatchedVerificationState }),
})

function nextClaim({ sqlite }: StorageContext, job: Job) {
  const grouped = sqlite
    .prepare(`SELECT id FROM setup_revisions WHERE id=? AND
    json_extract(record_json,'$.analysis.processing.grouping')='adjacent-headings-1'`)
    .get(job.setupRevisionId)
  if (!grouped) return null
  const row = sqlite
    .prepare(`SELECT record_json FROM analysis_revisions
    WHERE json_extract(record_json,'$.wholeBook.batched.setupId')=?
    AND json_extract(record_json,'$.wholeBook.batched.grantId')=?
    AND json_type(record_json,'$.wholeBook.batched.manifest')='object' ORDER BY rowid DESC LIMIT 1`)
    .get(job.setupRevisionId, job.grant.id)
  if (!row) return null
  const {
    cacheKey,
    wholeBook: { batched },
  } = revision.parse(JSON.parse(z.object({ record_json: z.string() }).parse(row).record_json))
  const manifest = batched.manifest
  if (!manifest) return false
  const done = new Set(batched.receipts.map((r) => r.targetId))
  const index = manifest.targets.findIndex((t) => !done.has(t.id))
  const next = manifest.targets[index]
  if (!next) return false
  const key = [job.setupRevisionId, job.grant.id, cacheKey, `batch-${next.id}`, index]
  return `wb-${contentDigest(JSON.stringify(key))}`
}

export function groupedClaimFilter(context: StorageContext) {
  const next = new Map<string, ReturnType<typeof nextClaim>>()
  return (job: Job) => {
    if (!job.id.startsWith("wb-") || job.stage !== "analysis") return true
    const key = JSON.stringify([job.setupRevisionId, job.grant.id])
    if (!next.has(key)) next.set(key, nextClaim(context, job))
    const permitted = next.get(key)
    return permitted === null || permitted === job.id
  }
}
