import { spawnSync } from "node:child_process"
import { readFileSync, readSync } from "node:fs"
import { isAbsolute, normalize } from "node:path"

const unknown = {
  freshness: "unknown",
  status: "unknown",
  models: "unknown",
  live: false,
  meter: false,
}
const python =
  "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app/Contents/MacOS/Python"
const profile = `(version 1)(deny default)(import "system.sb")
(allow process-exec (literal "${python}"))
(allow file-read* file-map-executable (literal "${python}")
 (subpath "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework"))
(allow file-read-metadata)
(allow file-read-data (literal (param "TARGET")))
(deny network*)(deny file-write*)`

function inspect() {
  if (
    process.platform !== "darwin" ||
    process.argv.length !== 3 ||
    process.argv[2] !== "--stored-managed-status"
  )
    return unknown
  const buffer = Buffer.alloc(1025)
  let count = 0
  while (count < buffer.length) {
    const received = readSync(0, buffer, count, buffer.length - count, null)
    if (!received) break
    count += received
  }
  const path = buffer.toString("utf8", 0, count)
  if (
    count > 1024 ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    !/^\/private\/var\/folders\/[a-zA-Z0-9._ /-]+\/status-control-[a-zA-Z0-9]{6}\/studio\.sqlite$/u.test(
      path,
    )
  )
    return unknown
  const code = readFileSync(new URL("./ten31-status-reader.py", import.meta.url), "utf8")
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    ["-D", `TARGET=${path}`, "-p", profile, python, "-ISB", "-c", code],
    {
      cwd: "/",
      env: {},
      input: path,
      encoding: "utf8",
      timeout: 4000,
      killSignal: "SIGKILL",
      maxBuffer: 128,
      stdio: ["pipe", "pipe", "ignore"],
    },
  )
  if (result.status !== 0 || result.error) return unknown
  const match = /^(connected|pending|disconnected|expired|error) (unknown|listed|empty)\n$/u.exec(
    result.stdout,
  )
  if (!match || (match[1] !== "connected" && match[2] !== "unknown")) return unknown
  return { ...unknown, freshness: "stale", status: match[1], models: match[2] }
}
try {
  process.stdout.write(JSON.stringify(inspect()))
} catch {
  process.stdout.write(JSON.stringify(unknown))
}
