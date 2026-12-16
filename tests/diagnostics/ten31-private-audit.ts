import { constants } from "node:fs"
import { lstat, mkdtemp, open, readdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { measureSourceDocument } from "@reading-studio/ingestion/source-document"
import { openStorage } from "@reading-studio/storage"
import { inspectOriginal, inventoryReport } from "./ten28-local-inventory.ts"
import { localDiscovery } from "./ten31-private-discovery.ts"
import { classify, readiness, textFloor } from "./ten31-private-gates.ts"
import { privatePlan } from "./ten31-private-plan.ts"

export async function select(root: string, enabled: boolean, basename?: string) {
  if (!enabled) return null
  const repository = await realpath(fileURLToPath(new URL("../../", import.meta.url)))
  const actual = await realpath(root)
  if (actual === repository) {
    if (!basename || process.platform !== "darwin") return null
    try {
      const probe = await open("/bin/echo", constants.O_RDONLY)
      await probe.close()
      return null
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EPERM")) return null
    }
  } else if (!actual.startsWith(join(await realpath(tmpdir()), "private-control-"))) return null
  const candidates = (await readdir(root)).filter(
    (name) => /\.epub$/iu.test(name) && (basename === undefined || name === basename),
  )
  const [name] = candidates
  if (!name || candidates.length !== 1 || !/^[^./\\][^/\\]*\.epub$/u.test(name)) return null
  const path = join(root, name)
  const entry = await lstat(path, { bigint: true })
  if (!entry.isFile() || entry.nlink !== 1n) return null
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  const stable = async () => {
    for (const current of [
      await file.stat({ bigint: true }),
      await lstat(path, { bigint: true }),
    ]) {
      if (
        !current.isFile() ||
        current.nlink !== 1n ||
        current.dev !== entry.dev ||
        current.ino !== entry.ino ||
        current.size !== entry.size ||
        current.ctimeNs !== entry.ctimeNs
      )
        throw new Error("Input changed")
    }
  }
  return { file, stable }
}

async function inspect(
  input: NonNullable<Awaited<ReturnType<typeof select>>>,
  dir: string,
  progress: { stage: number },
) {
  await input.stable()
  progress.stage = 2
  const original = await inspectOriginal(input.file)
  progress.stage = 3
  const { edition, normalization, imageCounts } = await measureSourceDocument(input.file, {
    title: "Offline development",
  })
  progress.stage = 4
  const storage = openStorage({
    databasePath: join(dir, "audit.sqlite"),
    privateDataRoot: join(dir, "data"),
  })
  try {
    storage.sources.persistDocument({ edition, normalization })
    const stored = storage.sources.getNormalization(normalization.id)
    if (!stored || JSON.stringify(stored) !== JSON.stringify(normalization))
      throw new Error("Persistence mismatch")
    progress.stage = 5
    const report = inventoryReport(original, stored)
    const assets = stored.assets ?? []
    const states = (state: string) => assets.filter((a) => a.state === state).length
    const mismatch =
      original.occurrences.filter(({ resource, target }, i) => {
        const asset = assets[i]
        return (
          !asset ||
          asset.order !== i + 1 ||
          asset.resource !== resource ||
          (asset.state === "unreviewed" && asset.path !== target)
        )
      }).length + Math.max(0, assets.length - original.occurrences.length)
    const blocks = stored.resources.flatMap((r) => (r.status === "included" ? r.blocks : []))
    progress.stage = 6
    const plan = await privatePlan(
      stored,
      Math.max(assets.length, original.occurrences.length),
      dir,
    )
    progress.stage = 7
    const discovery = localDiscovery(storage, stored)
    const loss = classify(stored, original.occurrences.length)
    const emptyBodies = original.spine.filter((r) => r.body && !r.body.text)
    const upstreamNonempty = original.spine.filter((r) => r.body?.text).length
    const imageOnly = emptyBodies.filter(
      (r) =>
        r.body?.omitted.size === 2 &&
        r.body.omitted.has("removed:img") &&
        original.occurrences.some((o) => o.resource === r.path),
    ).length
    const blankOriginal = emptyBodies.filter(
      (r) => r.body?.omitted.size === 1 && r.body.omitted.has("empty-text"),
    ).length
    const counts = storage.counts()
    if (
      counts.grants ||
      counts.jobs ||
      counts.attempts ||
      counts.publications ||
      counts.normalizations !== 1 ||
      counts.editions !== 1
    )
      throw new Error("Unexpected side effects")
    await input.stable()
    const measurements = {
      spine: report.spine,
      upstreamNonempty,
      imageOnly,
      blankOriginal,
      extractionMisses: upstreamNonempty - report.matches,
      otherEmpty: emptyBodies.length - imageOnly - blankOriginal,
      matches: report.matches,
      headings: report.headings,
      paragraphs: report.paragraphs,
      textLoss: report.textLoss.length,
      headingLoss: report.headingLoss.length,
      orderOrRole: report.orderOrRole.length,
      missing: report.missing.length,
      empty: report.noTextCount,
      skipped: report.skipped.length,
      outside: report.outside,
      outsideLoss: report.outsideLoss.length,
      undeclared: report.undeclared.length,
      omissions: report.declared,
      partial: Number(report.coverage !== "complete"),
      normalizationLoss: (stored.omissions ?? []).filter((o) => o.reason.endsWith("-content"))
        .length,
      blocks: blocks.length,
      units: blocks.reduce((n, b) => n + b.text.length, 0),
      ...textFloor(blocks.reduce((n, b) => n + Buffer.byteLength(b.text), 0)),
      originalImages: original.occurrences.length,
      images: assets.length,
      assetMismatches: mismatch,
      uniqueReferencedAssets: original.images.uniqueReferencedAssets,
      expandedReferencedBytes: original.images.expandedReferencedBytes,
      uniqueReferencedBytes: original.images.uniqueReferencedBytes,
      resolvedUses: original.images.resolvedImageUses,
      manifestImages:
        original.images.jpegEntries + original.images.pngEntries + original.images.otherImages,
      inspected: imageCounts?.inspected ?? 0,
      inspectionBytes: imageCounts?.inspectionBytes ?? 0,
      recoveryBytes: imageCounts?.recoveryBytes ?? 0,
      recoveryExcess: imageCounts?.recoveryExcess ?? 0,
      unreviewed: states("unreviewed"),
      unsafe: states("unsafe"),
      unsupported: states("unsupported"),
      unavailable: states("unavailable"),
      overLimit: states("over-limit"),
      jobs: counts.jobs,
      attempts: counts.attempts,
      grants: counts.grants,
      admission: 0,
      ...discovery,
      ...loss,
      ...plan,
    }
    return { ...measurements, ...readiness(measurements, counts) }
  } finally {
    storage.close()
  }
}

export async function audit(root: string, enabled: boolean, basename?: string) {
  const progress = { stage: 1 }
  try {
    const input = await select(root, enabled, basename)
    if (!input) return { failed: 1, stage: 1 }
    try {
      const dir = await mkdtemp(join(tmpdir(), "local-audit-"))
      try {
        const result = await inspect(input, dir, progress)
        if (!Object.values(result).every((v) => Number.isSafeInteger(v) && v >= 0))
          throw new Error("Unsafe result")
        return { ...result, cleaned: 1 }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } finally {
      await input.file.close()
    }
  } catch {
    return { failed: 1, stage: progress.stage }
  }
}
