import { SourceFrame } from "../source-viewer/SourceRoutes.tsx"
import { SummaryIndex } from "./SummaryIndex.tsx"
import { SummaryPage } from "./SummaryPage.tsx"

export function SummaryRoutes() {
  const [, , revision = "", , setupId] = location.pathname.split("/")
  return (
    <SourceFrame>
      {setupId ? (
        <SummaryPage revision={revision} setupId={setupId} />
      ) : (
        <SummaryIndex revision={revision} />
      )}
    </SourceFrame>
  )
}
