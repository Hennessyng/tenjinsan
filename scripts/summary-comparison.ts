import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Code, compare, phases, scenarios } from "../tests/e2e/summary-comparison.ts"

const repo = resolve(import.meta.dirname, "..")
const latest = join(repo, ".omo/ten47-latest.json")
const env = { HOME: process.env["HOME"], PATH: process.env["PATH"] }
const markers =
  /garden|watering|harvest|volunteers|sentinel|weekly log|summary-process-(account|workspace)|@example|study-model|\/Users\/|\/private\/|Bearer |WITHHELD_FIXTURE/i

function run() {
  const root = mkdtempSync(join(tmpdir(), "summary-check-"))
  const rows: unknown[] = []
  const started = performance.now()
  const id = randomUUID()
  const base = {
    id,
    mode: "simulated-loopback",
    fixture: "epub-v1",
    repair: "test-only-scope-mapping",
    external: "not-authorized",
  }
  let stage = "prerequisites"
  let lastCompleted = "not-run"
  const guards: Record<"before" | "after", "pass" | "not-run" | "fail"> = {
    before: "not-run",
    after: "not-run",
  }
  let revision: string | undefined
  function result(status: "pass" | "fail" | "blocked" | "not-authorized") {
    const comparison = compare(rows)
    return {
      ...base,
      ...comparison,
      guards,
      revision,
      pending: phases.flatMap((phase) =>
        scenarios
          .filter(
            (scenario) =>
              !comparison.rows.some((row) => row.phase === phase && row.scenario === scenario),
          )
          .map((scenario) => ({ phase, scenario, status: "not-run" })),
      ),
      status,
      stage,
      lastCompleted,
      elapsedMs: Math.round(performance.now() - started),
    }
  }
  try {
    if (process.argv.length !== 2) return result("not-authorized")
    const vite = join(repo, "node_modules/.bin/vite")
    const playwright = join(repo, "node_modules/.bin/playwright")
    if (![vite, playwright].every((path) => existsSync(path))) return result("blocked")
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      env,
      encoding: "utf8",
    }).stdout?.trim()
    if (!head || !/^[a-f0-9]{40}$/.test(head)) return result("blocked")
    revision = head
    lastCompleted = stage
    stage = "build"
    const build = spawnSync(
      vite,
      ["build", "apps/studio", "--outDir", join(root, ".sisyphus/runs/TEN-30/ui-dist")],
      { cwd: repo, env: { ...env, TMPDIR: root }, stdio: "ignore" },
    )
    if (build.status !== 0) return result("blocked")
    lastCompleted = stage
    for (const phase of phases) {
      stage = phase
      const child = spawnSync(
        playwright,
        [
          "test",
          "-c",
          join(repo, "tests/e2e/summary-process.playwright.config.ts"),
          "--reporter=dot",
        ],
        { cwd: root, env: { ...env, TMPDIR: root, SUMMARY_PHASE: phase }, stdio: "ignore" },
      )
      const guard = join(root, `${phase}-guards`)
      guards[phase] = existsSync(guard) && readFileSync(guard, "utf8") === "pass" ? "pass" : "fail"
      for (const scenario of scenarios) {
        const path = join(root, `${phase}-${scenario}.json`)
        if (existsSync(path)) rows.push(JSON.parse(readFileSync(path, "utf8")))
        else if (stage === phase) {
          stage = `${phase}-${scenario}`
          const partial = join(root, `${phase}-${scenario}.stage`)
          lastCompleted = existsSync(partial)
            ? Code.parse(readFileSync(partial, "utf8"))
            : "not-run"
        }
      }
      if (child.error) return result("blocked")
      if (child.status !== 0 || guards[phase] !== "pass" || stage !== phase) return result("fail")
      lastCompleted = phase
    }
    stage = "comparison"
    const status = compare(rows).status === "pass" ? "pass" : "fail"
    if (status === "pass") lastCompleted = stage
    return result(status)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

function main() {
  mkdirSync(join(repo, ".omo"), { recursive: true, mode: 0o700 })
  rmSync(latest, { force: true })
  const report = run()
  const json = JSON.stringify(report, null, 2)
  const lines = [
    `Simulated comparison ${report.id}: ${report.status} (${report.elapsedMs}ms) stage=${report.stage} last=${report.lastCompleted} external=${report.external} guards=${report.guards.before}/${report.guards.after} repair=${report.repair} fixed=${report.fixed}`,
    ...report.pending.map((row) => `${row.phase} ${row.scenario} ${row.status}`),
    ...report.rows.map(
      (r) =>
        `${r.phase} ${r.scenario} ${r.run}: ${r.status} journey=${r.journey} expected=${r.expected} actual=${r.actual} dispatch=${r.dispatch}/${r.expectedDispatch} last=${r.lastCompleted} ${r.events.map((e) => `${e.code}@${e.ms}`).join(" ")}`,
    ),
  ]
  if (markers.test(json) || lines.some((line) => markers.test(line)))
    throw new TypeError("unsafe-diagnostic")
  const temporary = `${latest}.${report.id}`
  try {
    writeFileSync(temporary, json, { mode: 0o600, flag: "wx" })
    renameSync(temporary, latest)
  } finally {
    rmSync(temporary, { force: true })
  }
  process.stdout.write(`${lines.join("\n")}\n`)
  if (report.status !== "pass") process.exitCode = 1
}
try {
  main()
} catch (error) {
  if (!(error instanceof Error)) throw error
  process.stderr.write("comparison blocked: local-check-failed\n")
  process.exitCode = 1
}
