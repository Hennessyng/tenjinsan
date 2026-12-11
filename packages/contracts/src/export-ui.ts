import { z } from "zod"

export const ExportUi = z.enum(["en", "ja", "en+ja"])
export type ExportUi = z.infer<typeof ExportUi>
export const DEFAULT_EXPORT_UI: ExportUi = "en"
