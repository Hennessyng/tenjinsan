import { diagram, digest } from "./diagram.ts"
import { directionsMatch, pinnedPixels } from "./directions.ts"
import { score } from "./example-key.ts"
import { frame, parseAnswer, type Reading, type Stage } from "./frames.ts"
import { Ledger } from "./ledger.ts"
import { Scenario, scriptedReply } from "./script.ts"

function remaining(scenario: Scenario, stage: Stage) {
  const prior = Number(scenario === "prior-use")
  const pending = Number(scenario === "pending-use")
  const uncertain = Number(scenario === "uncertain-use")
  const spent = stage === "check" ? 1 + Number(scenario === "budget-drift") : 0
  return 2 - prior - pending - uncertain - spent
}

function simulateApproval(scenario: Scenario, stage: Stage, bytes: Buffer) {
  if (scenario === "no-exception" || scenario === "cancel-before") return null
  if (stage === "interpret" && scenario === "no-first-consent") return null
  if (stage === "check" && scenario === "no-second-consent") return null
  const expired = scenario === "expired" || (stage === "check" && scenario === "expired-check")
  return { stage, bytes: Buffer.from(bytes), expires: expired ? 0 : 120000 }
}

function attemptedFrame(scenario: Scenario, stage: Stage, bytes: Buffer) {
  const second = stage === "check"
  if (scenario === (second ? "changed-check-image" : "changed-image")) {
    const copy = Buffer.from(bytes)
    copy[copy.indexOf("iVBOR")] = 65
    return copy
  }
  if (second && scenario === "changed-candidate")
    return Buffer.from(bytes.toString().replace('["C","A"]', '["A","C"]'))
  if (scenario === "extra-field") return Buffer.concat([bytes, Buffer.from("synthetic-canary")])
  if (second && scenario === "oversized-check") return Buffer.alloc(32001)
  return bytes
}

export async function rehearse(input: Scenario) {
  const scenario = Scenario.parse(input)
  const ledger = await Ledger.fresh()
  try {
    const stop = () => ledger.report("unknown")
    if (!directionsMatch(pinnedPixels())) return stop()
    if (!ledger.reserve(remaining(scenario, "interpret"))) return stop()
    if (scenario === "restart-before") ledger.restart()
    const frozen = "a7324f35566fcbb14e974f90eba2bf354b5cec1ad6bfb599859937337c26d6a8"
    let elapsed = 0
    let candidate: Reading | undefined
    let firstApproval: ReturnType<typeof simulateApproval> = null
    for (const stage of ["interpret", "check"] as const) {
      if (stage === "check" && !candidate) return stop()
      const reviewed = frame(candidate)
      const approval: ReturnType<typeof simulateApproval> =
        stage === "check" && scenario === "reused-consent"
          ? firstApproval
          : simulateApproval(scenario, stage, reviewed)
      if (stage === "interpret") firstApproval = approval
      const bytes = attemptedFrame(scenario, stage, frame(candidate))
      const limit = scenario === "tighter-limit" ? 100 : 32000
      if (
        !approval ||
        approval.stage !== stage ||
        elapsed >= approval.expires ||
        (stage === "check" && scenario === "revoked") ||
        remaining(scenario, stage) < 1 ||
        bytes.length > limit ||
        !approval.bytes.equals(bytes) ||
        digest(diagram()) !== frozen
      )
        return stop()
      const hash = digest(bytes)
      if (!ledger.claim(stage, hash, bytes.length)) return stop()
      const reply = scriptedReply(scenario, stage)
      if (reply.crash) {
        ledger.restart()
        if (ledger.claim(stage, hash, bytes.length)) throw new TypeError("Unexpected replay")
        return stop()
      }
      elapsed += reply.elapsed
      const answerBytes = Buffer.byteLength(reply.text)
      const allowed =
        !reply.cancelled &&
        !reply.refusal &&
        reply.terminal &&
        reply.usage !== null &&
        reply.elapsed < 60000 &&
        elapsed < 120000 &&
        answerBytes <= 2048 &&
        reply.frame.length <= 32000
      const parsed = allowed ? parseAnswer(reply.text, stage) : undefined
      const complete =
        parsed &&
        !parsed.data.uncertain &&
        !(parsed.stage === "check" && parsed.data.verdict === "uncertain")
      const recorded = ledger.finish({
        stage,
        digest: hash,
        bytes: bytes.length,
        answerBytes,
        receivedBytes: reply.frame.length,
        elapsed: reply.elapsed,
        usage: reply.usage,
        complete: complete ? 1 : 0,
      })
      if (!recorded || !complete || !parsed) return stop()
      if (parsed.stage === "check")
        return ledger.report(candidate ? score(candidate, parsed.data) : "unknown")
      candidate = parsed.data
      if (scenario === "restart-between") ledger.restart()
    }
    return stop()
  } finally {
    await ledger.dispose()
  }
}
