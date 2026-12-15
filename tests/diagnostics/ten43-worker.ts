import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import Database from "better-sqlite3"
import { expect } from "vitest"
import type { importBook } from "../acceptance/ten28-book.ts"

type Book = Pick<
  Awaited<ReturnType<typeof importBook>>,
  "storage" | "databasePath" | "privateDataRoot"
>
const entry = fileURLToPath(new URL("../../apps/worker/src/index.ts", import.meta.url))

export async function runExportWorker(book: Book, finished?: () => boolean, crash = false) {
  const counts = book.storage.counts()
  const home = await mkdtemp(join(dirname(book.databasePath), "worker-"))
  const db = new Database(book.databasePath, { readonly: true })
  try {
    const registered = db.prepare("SELECT id FROM maintenance_instances WHERE role='worker'")
    const prior = new Set(registered.all().map((row) => JSON.stringify(row)))
    const child = spawn(process.execPath, ["--experimental-transform-types", entry], {
      cwd: home,
      env: {
        HOME: home,
        TMPDIR: home,
        PATH: "/usr/bin:/bin",
        DATABASE_PATH: book.databasePath,
        PRIVATE_DATA_ROOT: book.privateDataRoot,
        PLAYWRIGHT_BROWSERS_PATH:
          process.env.PLAYWRIGHT_BROWSERS_PATH ??
          chromium.executablePath().replace(/[/\\]chromium-\d+[/\\].*$/u, ""),
      },
      stdio: ["ignore", "ignore", "inherit"],
    })
    const exit = once(child, "exit")
    const deadline = Date.now() + 30000
    try {
      // For stale-only queues, observe repeated commits after worker registration.
      let version: unknown
      let changes = 0
      while (true) {
        if (Date.now() > deadline) {
          const states = db
            .prepare(`SELECT state, json_extract(record_json,'$.format') AS format,
            json_extract(record_json,'$.error') AS error FROM publication_outputs ORDER BY rowid`)
            .all()
          throw new Error(`Worker progress timeout: ${JSON.stringify(states)}`)
        }
        if (registered.all().some((row) => !prior.has(JSON.stringify(row)))) {
          if (finished?.()) break
          if (!finished) {
            const next = db.pragma("data_version", { simple: true })
            if (version !== next) changes++
            version = next
            if (changes >= 4) break
          }
        }
        if ((await Promise.race([exit, delay(10)])) !== undefined)
          throw new Error("Worker exited before progress")
      }
    } finally {
      child.kill(crash ? "SIGKILL" : "SIGTERM")
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000)
      try {
        expect(await exit).toEqual(crash ? [null, "SIGKILL"] : [0, null])
      } finally {
        clearTimeout(timer)
      }
    }
    if (!crash) {
      expect(registered.all()).toEqual([])
      expect(db.prepare("SELECT token FROM maintenance_requests").all()).toEqual([])
    }
    expect(book.storage.counts()).toEqual(counts)
  } finally {
    db.close()
    await rm(home, { recursive: true, force: true })
  }
}
