import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { processSummary } from "./summary-process-documents.ts"

export function fingerprint(upload: Buffer, source: object) {
  return createHash("sha256").update(upload).update(JSON.stringify(source)).digest("hex")
}

export function assertionDigest() {
  const hash = createHash("sha256")
  for (const file of [
    "response.spec",
    "process-actions",
    "process-documents",
    "process-fixture",
    "adapter",
    "replay",
    "comparison",
    "normal-app.spec",
  ])
    hash.update(readFileSync(join(import.meta.dirname, `summary-${file}.ts`)))
  return hash.digest("hex")
}

export function examples() {
  const { coverage, ...body } = processSummary("EPUB")
  return {
    healthy: processSummary("EPUB"),
    malformed: {},
    regression: { ...body, scope: coverage },
  }
}

export function adapt(input: object, phase: "before" | "after") {
  if (phase === "after" && "scope" in input) {
    const { scope, ...body } = input
    return { ...body, coverage: scope }
  }
  return input
}
