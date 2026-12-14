import { setupDecisionHeading, setupProgressUrl } from "@reading-studio/contracts/setup-progress"
import type { SourcePreparationFailure } from "@reading-studio/contracts/source"
import type { ReactElement } from "react"
import { useContext, useEffect, useRef, useState } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { BookDiscovery } from "../jobs/BookDiscovery.tsx"
import { ExplicitLibraryStudy } from "../library/client.ts"
import { captureEditSave, requestDeparture } from "../library/useUnsavedEdits.ts"
import {
  SourcePreparationError,
  SourceRequestError,
  sourceCommand,
  sourceRequest,
} from "../source-viewer/client.ts"
import { SourceFrame } from "../source-viewer/SourceRoutes.tsx"
import type { SavedSetupDecision, SetupSelection } from "./client.ts"
import {
  SetupChoices,
  SetupCreated,
  SetupDecision,
  type SetupReview,
  SetupReviewResponse,
} from "./client.ts"
import { LocalComparison } from "./LocalComparison.tsx"
import { PreparationRefusal } from "./PreparationRefusal.tsx"
import { Recovery, RecoveryPanel } from "./RecoveryPanel.tsx"
import { SetupChoices as ChoicesView } from "./SetupChoices.tsx"
import { SetupModeReview as ReviewView } from "./SetupModeReview.tsx"
import { SetupSavedStatus } from "./SetupSavedStatus.tsx"

type Page =
  | { readonly kind: "recovery" }
  | { readonly kind: "loading" }
  | { readonly kind: "choices"; readonly value: z.infer<typeof SetupChoices> }
  | { readonly kind: "review"; readonly value: z.infer<typeof SetupReview> }
  | { readonly kind: "result"; readonly decision: "cancel" }
  | (SavedSetupDecision & { readonly kind: "result"; readonly progressUrl: string })
  | { readonly kind: "error"; readonly status: number; readonly localReview?: boolean }

function reviewedPage(value: z.infer<typeof SetupReviewResponse>, setupId: string): Page {
  if (!("decision" in value)) return { kind: "review", value }
  switch (value.decision) {
    case "send":
      return {
        kind: "result",
        ...value,
        progressUrl: value.progressUrl ?? setupProgressUrl(setupId),
      }
    case "cancel":
      return { kind: "result", decision: "cancel" }
    case "revise":
      return { kind: "error", status: 409 }
    default:
      return assertNever(value)
  }
}

function assertNever(value: never): never {
  throw new TypeError(`Unknown setup decision: ${value}`)
}

export function SetupRoutes(): ReactElement {
  const { t, locale } = useLanguage()
  const [, , revision, , setupId] = window.location.pathname.split("/")
  const base = `/api/study-setup/${encodeURIComponent(revision ?? "")}`
  const selected = useContext(ExplicitLibraryStudy)
  const supplied = new URLSearchParams(location.search)
  const query = new URLSearchParams()
  if (supplied.has("studyId") || supplied.has("editionId")) {
    for (const key of ["studyId", "editionId"])
      for (const value of supplied.getAll(key)) query.append(key, value)
  } else if (selected !== undefined) {
    query.set("studyId", selected?.id ?? "")
    query.set("editionId", selected?.editionId ?? "")
  }
  const validSelection =
    selected === undefined ||
    (selected?.normalizations.includes(revision ?? "") === true &&
      query.getAll("studyId").length === 1 &&
      query.get("studyId") === selected.id &&
      query.getAll("editionId").length === 1 &&
      query.get("editionId") === selected.editionId)
  const withStudy = (path: string) => (query.size ? `${path}?${query}` : path)
  const endpoint = withStudy(setupId ? `${base}/${encodeURIComponent(setupId)}` : base)
  const sourceSetup = withStudy(`/sources/${revision}/setup`)
  const [page, setPage] = useState<Page>({ kind: "loading" })
  const [recovery, setRecovery] = useState<z.infer<typeof Recovery>>()
  const [busy, setBusy] = useState(false)
  const deciding = useRef(false)
  const [message, setMessage] = useState("")
  const [refusal, setRefusal] = useState<SourcePreparationFailure | null>(null)
  const alert = useRef<HTMLParagraphElement>(null)
  const result = useRef<HTMLHeadingElement>(null)
  const resultReady = page.kind === "result"
  useEffect(() => {
    if (message) alert.current?.focus()
  }, [message])
  useEffect(() => {
    if (resultReady) result.current?.focus()
  }, [resultReady])
  useEffect(() => {
    const controller = new AbortController()
    const load = setupId
      ? sourceRequest(endpoint, z.unknown(), controller.signal).then((value): Page => {
          const state = z.object({ recovery: Recovery.optional() }).parse(value).recovery
          if (!controller.signal.aborted) setRecovery(state)
          if (state && state.state !== "open") return { kind: "recovery" }
          return reviewedPage(SetupReviewResponse.parse(value), setupId ?? "")
        })
      : sourceRequest(endpoint, SetupChoices, controller.signal).then(
          (value) => ({ kind: "choices", value }) as const,
        )
    load.then(
      (value) => {
        if (!controller.signal.aborted) setPage(value)
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        setPage({
          kind: "error",
          status: error instanceof SourceRequestError ? error.status : 500,
          localReview:
            error instanceof SourceRequestError && error.code === "recovery-local-required",
        })
      },
    )
    return () => controller.abort()
  }, [endpoint, setupId])
  async function create(selection: SetupSelection): Promise<void> {
    if (
      !validSelection ||
      (selected &&
        page.kind === "choices" &&
        selected.editionId !== page.value.normalization.editionId)
    ) {
      setMessage(t("room.missing.chooseStudy"))
      return
    }
    const committed = captureEditSave()
    setBusy(true)
    setMessage("")
    try {
      const created = await sourceCommand(withStudy(base), selection, SetupCreated)
      committed()
      requestDeparture(() =>
        window.location.assign(withStudy(`/sources/${revision}/setup/${created.setupId}`)),
      )
    } catch (error) {
      setMessage(
        error instanceof SourceRequestError && error.status === 422
          ? t("setup.coverage.empty")
          : t("setup.saveError"),
      )
      setBusy(false)
    }
  }
  async function decide(decision: "send" | "resume" | "revise" | "cancel"): Promise<void> {
    if (!validSelection) {
      setMessage(t("room.missing.chooseStudy"))
      return
    }
    if (deciding.current) return
    deciding.current = true
    setBusy(true)
    setMessage("")
    setRefusal(null)
    try {
      const result = await sourceCommand(endpoint, { decision }, SetupDecision)
      if (result.decision === "revise") window.location.assign(sourceSetup)
      else if (result.decision === "send") setPage(reviewedPage(result, setupId ?? ""))
      else setPage({ kind: "result", decision: "cancel" })
    } catch (error) {
      if (error instanceof SourcePreparationError) {
        setRefusal(error.failure)
        return
      }
      if (decision === "send" || decision === "resume") {
        try {
          const persisted = await sourceRequest(
            endpoint,
            SetupReviewResponse,
            AbortSignal.timeout(15000),
          )
          setPage(reviewedPage(persisted, setupId ?? ""))
          if ("decision" in persisted) return
        } catch (readError) {
          if (!(readError instanceof Error)) throw readError
        }
      }
      if (error instanceof SourceRequestError && error.refusal === "epub-inventory") {
        setMessage(t("setup.epubInventory"))
        return
      }
      setMessage(
        error instanceof SourceRequestError && error.refusal !== null
          ? t("setup.schedulingBlocked", { code: error.refusal })
          : error instanceof SourceRequestError && error.status === 409
            ? t("setup.stale")
            : t("setup.decisionError"),
      )
    } finally {
      deciding.current = false
      setBusy(false)
    }
  }
  return (
    <SourceFrame>
      <div>
        {recovery && (
          <RecoveryPanel
            endpoint={endpoint}
            value={recovery}
            disabled={busy || !validSelection}
            onChange={(value) => {
              setRecovery(value)
              setPage({ kind: "recovery" })
            }}
          />
        )}
        {refusal && <PreparationRefusal failure={refusal} />}
        {(page.kind === "choices" || page.kind === "review") && page.value.comparison && (
          <LocalComparison value={page.value.comparison} />
        )}
        {message && (
          <p role="alert" ref={alert} tabIndex={-1}>
            {message}
          </p>
        )}
        {page.kind === "loading" && (
          <p className="workspace-loading" role="status">
            {t("setup.loading")}
          </p>
        )}
        {page.kind === "error" && (
          <section className="setup workspace-error">
            <h1>{t("setup.unavailable")}</h1>
            {page.localReview ? (
              <p>
                {locale === "ja"
                  ? "復元はローカル版のみで行えます。管理者に依頼し、ローカル版で確認を終了または中止した後、新しいバックアップを復元してください。以前の送信許可は使えません。"
                  : "Recovery is local only. Ask the library owner to finish or abandon review locally, then restore a fresh backup here. Earlier grants cannot be reused."}
              </p>
            ) : (
              <>
                <p>{selected === null ? t("room.missing.chooseStudy") : t("setup.stale")}</p>
                <a href={sourceSetup}>{t("setup.back")}</a>
              </>
            )}
          </section>
        )}
        {page.kind === "choices" && (
          <ChoicesView value={page.value} onSubmit={create} busy={busy} />
        )}
        {page.kind === "review" && (
          <>
            <ReviewView value={page.value} onDecision={decide} busy={busy} />
            <BookDiscovery key={page.value.setup.id} setup={page.value.setup.id} />
          </>
        )}
        {page.kind === "result" && (
          <section className="setup">
            <h1 ref={result} tabIndex={-1}>
              {page.decision === "send"
                ? t(setupDecisionHeading(page.analysisProgress, page.schedulingFailure))
                : t("setup.cancelled")}
            </h1>
            {page.decision === "send" ? (
              <SetupSavedStatus value={page} onResume={() => decide("resume")} busy={busy} />
            ) : (
              <p>{t("setup.cancelledNote")}</p>
            )}
            <p>
              <a href={sourceSetup}>{t("setup.back")}</a>
            </p>
          </section>
        )}
      </div>
    </SourceFrame>
  )
}
