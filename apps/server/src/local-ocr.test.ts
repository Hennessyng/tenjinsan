import { spawnSync } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { expect, it } from "vitest"
import { policy } from "./local-ocr.ts"

const engine = "/opt/homebrew/bin/tesseract"
const data = "/opt/homebrew/share/tessdata"
const available =
  process.platform === "darwin" && existsSync(engine) && existsSync("/usr/bin/sandbox-exec")

function probe(path: string) {
  return spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      `${policy}\n(allow process-exec (literal "/bin/dd"))`,
      "/bin/dd",
      `if=${path}`,
      "bs=1",
      "count=1",
    ],
    {
      cwd: "/",
      env: { LC_ALL: "C" },
      timeout: 2000,
      killSignal: "SIGKILL",
      maxBuffer: 1024,
    },
  )
}

it.runIf(available)(
  "permits the OCR engine but denies unrelated Homebrew reads through links and real paths",
  () => {
    expect(probe(engine).status).toBe(0)
    const unrelated = [
      "/opt/homebrew/opt/podman/bin/podman",
      `${data}/osd.traineddata`,
      "/opt/homebrew/opt/tesseract/include/tesseract/baseapi.h",
    ].filter((path) => existsSync(path))
    expect(unrelated.length).toBeGreaterThan(0)
    for (const path of new Set(unrelated.flatMap((p) => [p, realpathSync(p)]))) {
      const result = probe(path)
      expect.soft(result.status, path).toBe(1)
      expect.soft(result.stderr.toString(), path).toContain("Operation not permitted")
      expect.soft(result.stdout.length, path).toBe(0)
    }
  },
)
