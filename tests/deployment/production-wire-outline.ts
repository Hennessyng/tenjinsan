import { z } from "zod"
import { citationTable } from "./production-wire-lesson.ts"
import type { productionWirePrompt } from "./production-wire-prompt.ts"

const label = (en: string, ja: string) => ({ en, ja })

export function outlineReply(
  prompt: string,
  retained: ReturnType<typeof productionWirePrompt>["retained"],
): unknown {
  const fields = /Brief: (\{.*\}) Evidence: (\[.*\])\n\[/s.exec(prompt)
  if (!fields) throw new TypeError("Outline prompt has no approved brief and evidence")
  const brief = z
    .object({
      guidingQuestion: z.object({ en: z.string(), ja: z.string() }),
      supportingQuestions: z.array(z.object({ en: z.string(), ja: z.string() })),
      exclusions: z.array(z.string()),
      purpose: z.string(),
    })
    .parse(JSON.parse(fields[1] ?? ""))
  const evidence = z
    .array(z.object({ sources: z.array(z.unknown()).min(1) }))
    .parse(JSON.parse(fields[2] ?? ""))
  const citations = citationTable(prompt)
  const sources = evidence.flatMap((finding) =>
    finding.sources.map((id) => citations.get(z.string().parse(id))),
  )
  const revisionMatch = /Revision: (\{.*\})\. Citations:/s.exec(prompt)
  const revision = revisionMatch
    ? z
        .object({
          previous: z.object({
            sections: z.array(
              z.object({
                id: z.string(),
                title: z.object({ en: z.string(), ja: z.string() }),
                theme: z.object({ en: z.string(), ja: z.string() }),
                questionIndex: z.number(),
                learningGoals: z.array(z.object({ en: z.string(), ja: z.string() })),
                sources: z.array(z.unknown()),
                visualIntents: z.array(z.object({ en: z.string(), ja: z.string() })),
                visualKind: z.string(),
                visualEvidence: z.array(z.unknown()),
                flags: z.array(z.string()),
              }),
            ),
          }),
          feedback: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("choice"), value: z.string() }),
            z.object({ kind: z.literal("custom"), text: z.string() }),
          ]),
        })
        .parse(JSON.parse(revisionMatch[1] ?? ""))
    : null
  const sections = revision
    ? revision.previous.sections.map((section) => ({
        ...section,
        visualIntents: [
          revision.feedback.kind === "custom"
            ? label(revision.feedback.text, revision.feedback.text)
            : label("Simpler source panel", "簡潔な資料図"),
        ],
        visualKind: "illustrative-model",
      }))
    : [brief.guidingQuestion, ...brief.supportingQuestions].map((question, index) => ({
        id: `section-${index + 1}`,
        title: question,
        theme: brief.guidingQuestion,
        questionIndex: index,
        learningGoals: [question],
        sources,
        visualIntents: [label("Compare source and limitation", "根拠と限界を比較する")],
        visualKind: "illustrative-model",
        visualEvidence: [],
        flags: [],
      }))
  return {
    title: brief.guidingQuestion,
    theme: label(`Study ${brief.purpose}`, "問いと根拠を学ぶ"),
    sections,
    qualifications: retained?.qualifications ?? [],
    excludedAreas: retained?.excludedAreas ?? brief.exclusions,
  }
}
