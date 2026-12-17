import { AppSummaryOutput } from "@reading-studio/contracts"
import { z } from "zod"
import { examples } from "./summary-adapter.ts"

// Only a synthetic shape crosses the process boundary, never a receipt or a verdict.
const shape = z.enum(["empty-object", "epub-v1", "scope-v1"]).parse(process.argv[2])
const fixture = examples()
const candidate = {
  "empty-object": fixture.malformed,
  "epub-v1": fixture.healthy,
  "scope-v1": fixture.regression,
}[shape]
process.stdout.write(
  AppSummaryOutput.safeParse(candidate).success ? "replay-valid" : "replay-invalid",
)
