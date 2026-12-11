import { AppSummaryOutput } from "@reading-studio/contracts"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"

export const summaryTrialText =
  "Garden Notes (synthetic)\n\nVolunteers recorded watering in a weekly log for four weeks. The log helped them notice dry beds and coordinate visits.\n\nThe notes do not prove that keeping a log increased the harvest. Weather and planting dates also changed. One bed did well despite an incomplete log."
export const processSummary = (format: "EPUB" | "TXT") =>
  AppSummaryOutput.parse({
    summary:
      "The garden notes describe how a watering log helped volunteers coordinate care, without establishing that the log caused a larger harvest.",
    keyIdeas: ["A shared watering log helped volunteers notice dry beds and coordinate visits."],
    qualifications: [
      "Weather and planting dates also changed; one bed did well despite an incomplete log.",
    ],
    coverage:
      format === "EPUB"
        ? "Extracted garden notes only. An appendix and executable element were omitted."
        : "The complete extracted garden notes are represented.",
  })
export const summaryTxt = Buffer.from(`TXT garden log\n\n${summaryTrialText}`, "utf8")
export const summaryEpub = zipFixture([
  ...epubEntries.map((entry) => {
    switch (entry.name) {
      case "book/chapter.xhtml":
        return {
          ...entry,
          text: `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Garden notes</title></head><body><h1>EPUB garden log</h1>${summaryTrialText
            .split("\n\n")
            .map((text) => `<p>${text}</p>`)
            .join("")}<script>OMITTED_SCRIPT_SENTINEL</script></body></html>`,
        }
      case "book/package.opf":
        return {
          ...entry,
          text: entry.text.replace(
            "</manifest>",
            '<item id="appendix" href="appendix.xhtml" media-type="application/xhtml+xml"/></manifest>',
          ),
        }
      default:
        return entry
    }
  }),
  {
    name: "book/appendix.xhtml",
    text: '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Appendix</title></head><body><p>OMITTED_APPENDIX_SENTINEL</p></body></html>',
  },
])
