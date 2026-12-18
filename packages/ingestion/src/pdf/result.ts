import { createHash } from "node:crypto"
import { z } from "zod"
import { DOCUMENT_LIMITS } from "../document-policy.ts"

export function pageDigest(text: string) {
  return createHash("sha256").update(text, "utf16le").digest("hex")
}

const limit = DOCUMENT_LIMITS.pdf
const ordinal = z.number().int().positive().max(limit.pages)
export const PdfResult = z.union([
  z.strictObject({ error: z.enum(["limit-exceeded", "protected-document", "invalid-pdf"]) }),
  z
    .strictObject({
      declaredPages: z.number().int().nonnegative().max(limit.pages),
      originals: z.array(z.string().regex(/^[0-9a-f]{64}$/u)).max(limit.pages),
      pages: z
        .array(z.strictObject({ page: ordinal, text: z.string().max(limit.characters) }))
        .max(limit.pages),
      omissions: z
        .array(
          z.strictObject({
            page: z.number().int().positive(),
            reason: z.enum(["no-selectable-text", "unicode-map-error", "unsupported-pdf-text"]),
            details: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)).max(16),
          }),
        )
        .max(DOCUMENT_LIMITS.pdf.pages)
        .optional(),
    })
    .superRefine((value, context) => {
      const pages = new Map(value.pages.map(({ page, text }) => [page, text]))
      if (
        value.originals.length !== value.declaredPages ||
        pages.size !== value.pages.length ||
        value.pages.some(({ page }) => page > value.declaredPages)
      )
        context.addIssue({ code: "custom", message: "Invalid PDF inventory" })
      if (value.pages.reduce((sum, { text }) => sum + text.length, 0) > limit.characters)
        context.addIssue({ code: "custom", message: "PDF character bound exceeded" })
      const seen = new Set<number>()
      for (const omission of value.omissions ?? []) {
        if (
          omission.page > value.declaredPages ||
          seen.has(omission.page) ||
          pages.get(omission.page)?.trim()
        )
          context.addIssue({ code: "custom", message: "Invalid PDF omission identity" })
        seen.add(omission.page)
      }
    }),
])
export function pageOmission(
  page: number,
  failure: string,
  accountReasons: readonly string[] = [],
) {
  const reason =
    failure === "no-selectable-text" || failure === "unicode-map-error"
      ? failure
      : "unsupported-pdf-text"
  const codes = [failure, ...accountReasons].map((code) =>
    /^[a-z][a-z0-9-]{0,63}$/u.test(code) ? code : "parser-invariant",
  )
  return {
    page,
    reason,
    details: [...new Set(codes.filter((code) => code !== reason))].slice(0, 16),
  }
}
