import { workspace } from "./files.ts"
import { parseReading, seal } from "./seal.ts"

try {
  const root = workspace()
  if (process.versions.node.split(".")[0] !== "24") throw new TypeError("Expected Node 24")
  if (process.argv.length === 3 && process.argv[2] === "--preflight") {
    if (!parseReading('{"labels":[],"arrows":[],"isolated":[],"uncertain":true}'))
      throw new TypeError("Reader unavailable")
    console.info("Reader ready. No attempt used.")
  } else if (process.argv.length === 2) console.info(seal(root))
  else throw new TypeError("Invalid command")
} catch (error) {
  if (!(error instanceof Error)) throw error
  console.error("Invalid or already submitted. Stop; do not retry.")
  process.exitCode = 1
}
