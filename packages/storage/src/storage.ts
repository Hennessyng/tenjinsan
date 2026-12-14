import type Database from "better-sqlite3"
import { z } from "zod"
import { PrivateBlobStore } from "./blob-store.ts"
import { BriefRepository } from "./briefs.ts"
import type { StorageContext, StorageDiagnostics } from "./database.ts"
import { databaseDiagnostics, openDatabase } from "./database.ts"
import { ContractBoundaryError, StoredRecordError } from "./errors.ts"
import { type ExecutionRepository, SqliteExecutionRepository } from "./execution.ts"
import { FullBookConsentRepository } from "./full-book-consent.ts"
import { FullBookExecutionRepository } from "./full-book-execution.ts"
import { FullBookManagedConsents } from "./full-book-managed-consent.ts"
import { FullBookManagedRunner } from "./full-book-managed-runner.ts"
import { FullBookRecoveryRepository } from "./full-book-recovery.ts"
import { InterviewRepository } from "./interviews.ts"
import { KnowledgeHistory } from "./knowledge-history.ts"
import { ensureLibraryOwner } from "./library-owner.ts"
import { LiveStudyBudget } from "./live-budget-admin.ts"
import type { LiveStudyGuard } from "./live-study-guard.ts"
import { MaintenanceAdmission } from "./maintenance.ts"
import {
  holdMaintenanceProcess,
  registerMaintenanceInstance,
  releaseMaintenanceInstance,
} from "./maintenance-process-lock.ts"
import { OutlineRepository } from "./outlines.ts"
import { ProseIndexes } from "./prose-indexes.ts"
import { ProviderConnections } from "./provider-connections.ts"
import { PublicationOutputs } from "./publication-outputs.ts"
import { ReaderDirections } from "./reader-directions.ts"
import { parseInput, readProperty } from "./records.ts"
import { ReviewRepository } from "./reviews.ts"
import { RevisionRepository } from "./revisions.ts"
import { SetupSchedulingRepository } from "./setup-scheduling.ts"
import { type SourceRepository, SqliteSourceRepository } from "./sources.ts"
import { SubscriptionConnections } from "./subscription-connections.ts"
import { SubscriptionLogin } from "./subscription-login.ts"
import { SubscriptionSessionStore } from "./subscription-session-store.ts"
import { SqliteWorkflowRepository, type WorkflowRepository } from "./workflow.ts"
import { AnalysisRepository } from "./workflow-analysis.ts"
import { PublicationRepository } from "./workflow-publication.ts"
import { StudyWorkflowRepository } from "./workflow-study.ts"

export type StorageCounts = {
  readonly editions: number
  readonly studies: number
  readonly normalizations: number
  readonly sourceBlocks: number
  readonly setups: number
  readonly grants: number
  readonly analyses: number
  readonly questions: number
  readonly answers: number
  readonly briefs: number
  readonly outlines: number
  readonly lessons: number
  readonly evidenceReports: number
  readonly approvals: number
  readonly privacyReviews: number
  readonly publications: number
  readonly runs: number
  readonly attempts: number
  readonly jobs: number
  readonly artifacts: number
}

export interface Storage {
  readonly knowledge: KnowledgeHistory
  readonly directions: ReaderDirections
  readonly proseIndexes: ProseIndexes
  readonly fullBookRecovery: FullBookRecoveryRepository
  readonly fullBookManaged: FullBookManagedRunner
  readonly fullBookManagedConsents: FullBookManagedConsents
  readonly fullBookExecution: FullBookExecutionRepository
  readonly fullBookConsent: FullBookConsentRepository
  readonly liveStudyBudget: LiveStudyBudget
  readonly liveStudyGuard: LiveStudyGuard
  readonly setupScheduling: SetupSchedulingRepository
  readonly grokSubscriptionLogin: SubscriptionLogin
  readonly subscriptionLogin: SubscriptionLogin
  readonly subscriptionConnections: SubscriptionConnections
  readonly providerConnections: ProviderConnections
  readonly maintenance: MaintenanceAdmission
  readonly revisions: RevisionRepository
  readonly publicationOutputs: PublicationOutputs
  readonly reviews: ReviewRepository
  readonly outlines: OutlineRepository
  readonly briefs: BriefRepository
  readonly interviews: InterviewRepository
  readonly sources: SourceRepository
  readonly workflow: WorkflowRepository
  readonly execution: ExecutionRepository
  readonly blobs: PrivateBlobStore
  libraryOwnerId(): string
  diagnostics(): StorageDiagnostics
  counts(): StorageCounts
  atomicWrite<T>(operation: () => T): T
  close(): void
}

function countRows(context: StorageContext, table: string): number {
  const row: unknown = context.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()
  const value = readProperty(row, `${table} count`, "count")
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new StoredRecordError(`${table} count`, table)
  }
  return value
}

class SqliteStorage implements Storage {
  readonly knowledge: KnowledgeHistory
  readonly directions: ReaderDirections
  readonly proseIndexes: ProseIndexes
  readonly fullBookRecovery: FullBookRecoveryRepository
  readonly fullBookManaged: FullBookManagedRunner
  readonly fullBookManagedConsents: FullBookManagedConsents
  readonly fullBookExecution: FullBookExecutionRepository
  readonly fullBookConsent: FullBookConsentRepository
  readonly liveStudyBudget: LiveStudyBudget
  readonly liveStudyGuard: LiveStudyGuard
  readonly setupScheduling: SetupSchedulingRepository
  readonly grokSubscriptionLogin: SubscriptionLogin
  readonly subscriptionLogin: SubscriptionLogin
  readonly subscriptionConnections: SubscriptionConnections
  readonly providerConnections: ProviderConnections
  readonly maintenance: MaintenanceAdmission
  readonly revisions: RevisionRepository
  readonly publicationOutputs: PublicationOutputs
  readonly reviews: ReviewRepository
  readonly outlines: OutlineRepository
  readonly briefs: BriefRepository
  readonly interviews: InterviewRepository
  readonly sources: SourceRepository
  readonly workflow: WorkflowRepository
  readonly execution: ExecutionRepository

  constructor(
    private readonly context: StorageContext,
    readonly blobs: PrivateBlobStore,
    private readonly processLock: Database.Database,
    private readonly instanceId: string,
    privateDataRoot: string,
  ) {
    this.liveStudyGuard = context.liveStudyGuard
    this.proseIndexes = new ProseIndexes(context)
    this.directions = new ReaderDirections(context)
    this.liveStudyBudget = new LiveStudyBudget(context.sqlite)
    this.providerConnections = new ProviderConnections(privateDataRoot)
    this.setupScheduling = new SetupSchedulingRepository(context)
    this.subscriptionConnections = new SubscriptionConnections(context)
    this.subscriptionLogin = new SubscriptionLogin(
      new SubscriptionSessionStore(context, this.subscriptionConnections),
      privateDataRoot,
    )
    this.grokSubscriptionLogin = new SubscriptionLogin(
      new SubscriptionSessionStore(context, this.subscriptionConnections, "grok-subscription"),
      privateDataRoot,
    )
    this.maintenance = new MaintenanceAdmission(context)
    const sources = new SqliteSourceRepository(context)
    this.fullBookConsent = new FullBookConsentRepository(context, sources)
    this.knowledge = new KnowledgeHistory(context, sources, this.fullBookConsent)
    this.fullBookExecution = new FullBookExecutionRepository(context, this.fullBookConsent)
    this.fullBookManagedConsents = new FullBookManagedConsents(context, this.fullBookConsent)
    this.fullBookRecovery = new FullBookRecoveryRepository(context, this.fullBookManagedConsents)
    this.fullBookManaged = new FullBookManagedRunner({
      grants: this.fullBookManagedConsents,
      execution: this.fullBookExecution,
      login: this.subscriptionLogin,
    })
    this.reviews = new ReviewRepository(context)
    const analyses = new AnalysisRepository(context, sources)
    this.interviews = new InterviewRepository(context, sources, analyses)
    this.briefs = new BriefRepository(context, sources, this.interviews)
    const study = new StudyWorkflowRepository(context, sources)
    const publications = new PublicationRepository(context, analyses, study)
    this.sources = sources
    this.workflow = new SqliteWorkflowRepository(analyses, study, publications)
    this.outlines = new OutlineRepository(context, { briefs: this.briefs, workflow: this.workflow })
    this.publicationOutputs = new PublicationOutputs(context, publications, this.outlines)
    this.execution = new SqliteExecutionRepository(context, sources, publications)
    this.revisions = new RevisionRepository(context, this)
  }

  libraryOwnerId(): string {
    return ensureLibraryOwner(this.context.sqlite)
  }
  atomicWrite<T>(operation: () => T): T {
    return this.context.sqlite.transaction(operation).immediate()
  }

  diagnostics(): StorageDiagnostics {
    return databaseDiagnostics(this.context.sqlite)
  }

  counts(): StorageCounts {
    return Object.freeze({
      editions: countRows(this.context, "book_editions"),
      studies: countRows(this.context, "studies"),
      normalizations: countRows(this.context, "normalization_revisions"),
      sourceBlocks: countRows(this.context, "source_blocks"),
      setups: countRows(this.context, "setup_revisions"),
      grants: countRows(this.context, "transmission_grants"),
      analyses: countRows(this.context, "analysis_revisions"),
      questions: countRows(this.context, "question_revisions"),
      answers: countRows(this.context, "answer_revisions"),
      briefs: countRows(this.context, "brief_revisions"),
      outlines: countRows(this.context, "outline_revisions"),
      lessons: countRows(this.context, "lesson_revisions"),
      evidenceReports: countRows(this.context, "evidence_reports"),
      approvals:
        countRows(this.context, "brief_approvals") +
        countRows(this.context, "outline_approvals") +
        countRows(this.context, "publication_approvals"),
      privacyReviews: countRows(this.context, "privacy_reviews"),
      publications: countRows(this.context, "publication_revisions"),
      runs: countRows(this.context, "generation_runs"),
      attempts: countRows(this.context, "external_attempts"),
      jobs: countRows(this.context, "jobs"),
      artifacts: countRows(this.context, "artifacts"),
    })
  }

  close(): void {
    this.grokSubscriptionLogin.close()
    this.subscriptionLogin.close()
    this.providerConnections.close()
    try {
      releaseMaintenanceInstance(this.context.sqlite, this.instanceId)
    } finally {
      try {
        this.context.sqlite.close()
      } finally {
        this.processLock.close()
      }
    }
  }
}

export function openStorage(input: unknown): Storage {
  const databasePath = readProperty(input, "storage configuration", "databasePath")
  const privateDataRoot = readProperty(input, "storage configuration", "privateDataRoot")
  if (typeof databasePath !== "string") throw new ContractBoundaryError("database path")
  if (typeof privateDataRoot !== "string") throw new ContractBoundaryError("private data root")
  const blobs = new PrivateBlobStore(privateDataRoot)
  const role = parseInput(
    z.enum(["api", "worker", "storage"]),
    readProperty(input, "storage configuration", "runtimeRole") ?? "storage",
    "storage runtime role",
  )
  const processLock = holdMaintenanceProcess(databasePath)
  let context: StorageContext | undefined
  try {
    context = openDatabase(
      databasePath,
      readProperty(input, "storage configuration", "liveStudyTarget"),
    )
    const instanceId = registerMaintenanceInstance(context.sqlite, role)
    return new SqliteStorage(context, blobs, processLock, instanceId, privateDataRoot)
  } catch (error) {
    context?.sqlite.close()
    processLock.close()
    throw error
  }
}
