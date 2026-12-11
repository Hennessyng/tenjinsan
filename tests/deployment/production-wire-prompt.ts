import { z } from "zod"

const Retained = z.object({
  qualifications: z.array(z.unknown()),
  excludedAreas: z.array(z.string()),
})
const Envelope = z.union([
  z.strictObject({ schemaRepair: z.unknown() }),
  z.strictObject({ responseSchema: z.unknown() }),
  z.strictObject({ outlineContract: z.object({ retained: Retained }) }),
])

export function productionWirePrompt(prompt: string) {
  const lines = prompt.split("\n")
  let count = 0
  let retained: z.infer<typeof Retained> | undefined
  for (const line of lines) {
    if (!line.startsWith("{")) break
    const envelope = Envelope.parse(JSON.parse(line))
    if ("outlineContract" in envelope) retained = envelope.outlineContract.retained
    count++
  }
  return { instruction: lines.slice(count).join("\n"), retained }
}
