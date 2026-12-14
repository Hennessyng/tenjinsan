import { workspace } from "./files.ts"
import { prepare, verify } from "./kit.ts"

try {
  const [command, commitment, response, ...extra] = process.argv.slice(2)
  const root = workspace()
  if (command === "prepare" && commitment === undefined) console.info(prepare(root))
  else if (command === "verify" && commitment && response && !extra.length)
    console.info(verify(root, commitment, response))
  else throw new TypeError("Invalid command")
} catch (error) {
  if (!(error instanceof Error)) throw error
  console.error("Invalid or already closed. Stop; do not retry.")
  process.exitCode = 1
}
