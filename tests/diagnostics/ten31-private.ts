import { type SpawnSyncOptionsWithStringEncoding, spawnSync } from "node:child_process"
import { lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const fields = new Set(
  `spine matches headings paragraphs textLoss headingLoss orderOrRole missing empty skipped outside outsideLoss undeclared omissions partial normalizationLoss blocks units originalImages images assetMismatches uniqueReferencedAssets expandedReferencedBytes uniqueReferencedBytes resolvedUses manifestImages inspected inspectionBytes recoveryBytes recoveryExcess unreviewed unsafe unsupported unavailable overLimit jobs attempts grants admission ordinaryGroups ordinaryWindows ordinaryOrdered ordinaryLimited ordinaryMinimum groups windows ordered limited peakMap peakVerification peakOutput parents minimumReadingAttempts imageAttempts earlyBlocked minimumTotal minimumShortfall twoSectionTotal omissionChecks minimumFindingChecks earlyShortfall fourBatchTotal missingRepairs unknownInputs cap companionFloor windowLimit requestLimit outputLimit liveMeter priorKnown priceKnown cleaned`.split(
    " ",
  ),
)
for (const key of `imageDeclarations emptyDeclarations structuralLoss unclassified excludedProse otherMedia removedMarkup unresolvedUses indexLimited persistedIndex passages emptyVectors navigable selfQueries selfLexicalFound selfHybridFound selfVectorFound ten39SelfProbe relatedHits brokenLinks candidates linkedEdges invalidEdges acceptedEdges graphStored graphIntegrity textBytes minimumWindows attemptFloor impossible`.split(
  " ",
))
  fields.add(key)
for (let i = 32; i <= 46; i++) fields.add(`ten${i}`)
for (const key of [
  "recursiveRepairPeak",
  "recursiveBaseChecks",
  "recursiveBaseRepairs",
  "recursiveStressRepairs",
])
  fields.add(key)
for (const field of "Valid Restarts Omissions Blocks Images Authority Ranges Windows Reductions Depth Root Peak LeafPeak Repair Headroom Base Stress SupportChecks OmissionChecks StressChecks CheckPeak".split(
  " ",
))
  fields.add(`recursive${field}`)
for (const key of [
  "comparisonRootFloorBytes",
  "comparisonRootOversize",
  "rootFloorBytes",
  "rootOversize",
])
  fields.add(key)
for (const key of `mapCalls parentCalls rootCalls omissionCalls windowCheckCalls rootCheckCalls recoveryCalls validationCalls graphCalls followUpCalls briefCalls outlineCalls rereadCalls lessonCalls visualCalls baseCalls repairSlots stressCalls stressAttempts baseGap1024 stressGap1024 stressGap2048 earlyProofCalls earlyProofRepairs supportedPreflight tokenUsageKnown providerMessagesKnown authorizedAttempts measuredMessages mapBytes omissionBytes findingBytes repairOverflows comparisonStressAttempts comparisonMeasuredMessages comparisonUnmeasuredMessages comparisonMapBytes comparisonOmissionBytes comparisonFindingBytes comparisonRepairOverflows ordinaryStressAttempts`.split(
  " ",
))
  fields.add(key)
for (const key of "upstreamNonempty imageOnly blankOriginal extractionMisses otherEmpty".split(" "))
  fields.add(key)
for (const key of "comparisonWindows comparisonOrdered comparisonLimited comparisonImageAttempts comparisonTotal comparisonShortfall comparisonMap comparisonCheck".split(
  " ",
))
  fields.add(key)

function cleanup(dir: string) {
  rmSync(dir, { recursive: true, force: true })
  if (lstatSync(dir, { throwIfNoEntry: false })) throw new Error("Cleanup failed")
}

export function aggregate(raw: string) {
  const values: unknown = JSON.parse(raw)
  if (
    typeof values === "object" &&
    values &&
    "failed" in values &&
    values.failed === 1 &&
    "stage" in values &&
    typeof values.stage === "number" &&
    [1, 2, 3, 4, 5, 6, 7].includes(values.stage)
  )
    return JSON.stringify({ failed: 1, stage: values.stage })
  if (!values || typeof values !== "object" || Object.keys(values).length !== fields.size)
    return null
  if (
    !Object.entries(values).every(
      ([key, value]) => fields.has(key) && Number.isSafeInteger(value) && value >= 0,
    )
  )
    return null
  if (
    !(
      "admission" in values &&
      values.admission === 0 &&
      "recursiveAuthority" in values &&
      values.recursiveAuthority === 0 &&
      "authorizedAttempts" in values &&
      values.authorizedAttempts === 0 &&
      "cap" in values &&
      values.cap === 64
    )
  )
    return null
  return JSON.stringify(values)
}

type Launcher = (
  file: string,
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => Pick<ReturnType<typeof spawnSync>, "status" | "stdout" | "error"> & {
  signal?: NodeJS.Signals | null
}
export function run(launch: Launcher = spawnSync) {
  if (
    process.argv.length !== 3 ||
    process.argv[2] !== "--local-exposed-only" ||
    process.env.TEN31_LOCAL !== "yes"
  )
    return null
  const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)))
  const temp = realpathSync(tmpdir())
  if (temp === root || temp.startsWith(`${root}/`)) return null
  const previous = process.umask(0o077)
  const dir = mkdtempSync(join(tmpdir(), "disposable-"))
  try {
    const scratch = realpathSync(dir)
    if (scratch.startsWith(`${root}/`)) return null
    const code = `import {audit} from './tests/diagnostics/ten31-private-audit.ts'; import {readFileSync} from 'node:fs'; const name=readFileSync(0,'utf8'); const out=await audit(process.cwd(),true,name);process.stdout.write(JSON.stringify(out))`
    const name = process.env.TEN31_SELECTION
    if (!name || name.length > 255 || /[\r\n]/u.test(name)) return null
    const result = launch(
      "/usr/bin/sandbox-exec",
      [
        "-D",
        `ROOT=${root}`,
        "-D",
        `SCRATCH=${scratch}`,
        "-p",
        '(version 1)(allow default)(deny network*)(deny file-write* (require-not (subpath (param "SCRATCH"))))(deny file-write* (subpath (param "ROOT")))(deny file-read-data (literal "/bin/echo"))',
        process.execPath,
        "--experimental-transform-types",
        "--input-type=module",
        "-e",
        code,
      ],
      {
        cwd: root,
        env: { HOME: dir, TMPDIR: dir, SQLITE_TMPDIR: dir },
        stdio: ["pipe", "pipe", "ignore"],
        input: name,
        encoding: "utf8",
        timeout: 480000,
        killSignal: "SIGKILL",
        maxBuffer: 8192,
      },
    )
    if (result.status !== 0 || result.error)
      return JSON.stringify({
        failed: 1,
        child: 1,
        timeout: Number(result.error?.name === "TimeoutError"),
        signal: Number(Boolean(result.signal)),
      })
    return aggregate(String(result.stdout)) ?? '{"failed":1,"invalidReport":1}'
  } finally {
    process.umask(previous)
    cleanup(dir)
  }
}
if (import.meta.main)
  try {
    const line = run()
    process.exitCode = line && !line.includes('"failed"') ? 2 : 1
    process.stdout.write(`${line ?? '{"failed":1}'}\n`)
  } catch {
    process.exitCode = 1
    process.stdout.write('{"failed":1}\n')
  }
