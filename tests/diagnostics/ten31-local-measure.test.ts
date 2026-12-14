import { it } from "vitest"
import { measureBook, measurementLine } from "./ten31-local-measure.ts"

const selected = process.env.TEN28_EPUB
it.skipIf(!selected)(
  "reports numeric totals only",
  async () => {
    if (!selected) return
    const counts = await measureBook(selected)
    console.info(measurementLine(counts))
  },
  300000,
)
