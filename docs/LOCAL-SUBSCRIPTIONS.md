# Local tool-managed subscriptions

## Current execution contract

Only **local managed ChatGPT** is eligible for new inference. Connection or model
discovery for other tools is not dispatch authority. Ordinary book summaries use
the [app-bounded policy](APP-SUMMARIES.md); strict study Send also needs verified
capacity for its exact reviewed route. Neither hosted operation nor a saved legacy
configuration enables an API-key fallback. Historical native release stays closed.

**Tenjinsan's call budget counts its issued generation attempts, including its own
schema repairs and approved retries. It does not count every request, retry or
continuation inside an official tool.** Provider-managed account settings can consume
existing credits or automatic reload. Tenjinsan does not purchase credits. Counters
are not hard provider-side spending or generation caps. Unknown usage remains unknown;
the output-token check is applied after receipt only when usage is reported.

These limitations appear in Setup Review before Send and in the job-result UI, not
only in this guide. Only selected, reviewed content is supplied as request input.
Local stopping or disconnection cannot undo provider work already sent.

After Send, the receipt reports persisted analysis scheduling for that setup and
grant and links to progress scoped to that approved setup. This link does not require
a saved global study selection and does not change it. Approval alone is not a completion claim. Queued/running,
already available, attention-needed and not-scheduled results are distinct. Inspect
existing progress before considering another attempt; do not click Send again just
to discover whether a previous request was queued.

## Official routes and supported restrictions

- **ChatGPT:** managed Codex App Server sign-in and refresh. Each generation uses a
  fresh ephemeral thread, an empty environment selection, no dynamic tools or selected
  capability roots, no approval escalation, and a read-only sandbox. Supported shell,
  code-mode, multi-agent, web, memory, hook, plugin and app features are disabled.
  Project-document loading is disabled. Configured MCP servers, unexpected loaded
  instruction sources or a changed reported model/provider cause refusal before input
  is sent. Text alone is not completion: the matching terminal turn must complete.
  Required-field response shapes use native JSON schema mode. Schemas containing
  optional object properties use explicit JSON guidance instead, because the native
  strict subset requires all properties to be required. The original application
  schema, lineage and citation checks are unchanged. The receipt records the output
  format; this is not a provider/model/account fallback or an automatic replay.
- **Grok (historical adapter, not a current inference route):** official ACP sign-in and cached OAuth refresh. The process receives an
  explicit empty tool allowlist, no memory/subagents/web/plan features and a one-tool-turn
  limit. Storage mode is explicitly local rather than remote history writeback.
  Each generation creates a new session with no supplied MCP servers, selects
  the requested model explicitly and uses only text input. The final prompt response
  must report normal terminal completion; streamed text alone cannot complete a job.
- **Both:** fresh local workspaces, narrowly constructed environment, tool-owned
  authentication state, no client filesystem/terminal capability and rejection of
  reverse capability requests. Tenjinsan does not grant arbitrary shell access or
  read/copy native authentication files. There is no API-key or silent model fallback.

This is **not full operating-system isolation**. Official tool internals, sampling,
provider routing behind model labels, local history and internal requests remain
tool-managed. Settings require compatible official tool versions. Native schema or
protocol incompatibility pauses/fails the request rather than selecting another route.
The installed binaries and live accounts have not been exercised by the fixtures.

Dedicated profiles with unexpected custom or system routing configuration are refused
before Send. The guard checks file presence/metadata only, never reads configuration
contents or native authentication files, and checks that the generated Grok policy
was not replaced during the operation. This deliberately excludes externally managed
or custom profiles whose per-model settings could select another billing route.
Tenjinsan maintains only its own generated policy file inside the dedicated profile;
it does not remove detected custom files or rewrite system policy to bypass the refusal.

Source references for the selected controls:

- [Codex thread-start parameters](https://github.com/openai/codex/blob/eb354a928b347856055b29fb55ecd740addf8f77/codex-rs/app-server-protocol/src/protocol/v2/thread.rs):
  an empty environment list disables environment access; ephemeral threads and explicit
  instructions/model selection are supported, and the response reports instruction sources.
- [Grok CLI agent overrides](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-shell/src/agent/config.rs):
  explicit main-agent tool flags replace the agent definition's tool selection.
- [Grok agent mode](https://docs.x.ai/build/cli/headless-scripting): ACP session and
  prompt lifecycle. An agent-turn limit is not advertised here as a provider-call ceiling.
- [OpenAI strict structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs):
  all object properties must be required. Tenjinsan does not change optional domain
  fields to null or weaken its validator to fit that transport subset.
- [Grok storage mode resolution](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-shell/src/config/mod.rs):
  an explicit local mode overrides environment and remote defaults for session writeback.

## Identity, consent and lifecycle

Consent binds the installation, provider, selected model, source scope, local connection
generation, connection revision, provider-managed billing route, execution-policy version
and observed account/workspace details. The generation is an opaque local identity;
Tenjinsan does not claim it is an immutable provider identifier. Missing native identity
fields are kept unknown. Reconnection or a change in observed account, workspace or
plan requires a new review. These fields participate in cache identity.

API controls require a loopback listener, loopback trusted origins and no trusted proxy.
Forwarded requests cannot use new subscription controls or Send. The production worker
also requires an explicit loopback `SERVER_HOST` for these routes. The library has no
application authentication: anyone who can reach the installation can access its controls.

Official-tool refresh runs before production stage resolution and again inside a locked
session before dispatch. Source consent is rechecked immediately before the input RPC
and after terminal completion. Disconnect/revocation cancels local work and prevents stale
completion from being accepted. There is no automatic retry of an unknown outcome.

For managed ChatGPT login, Tenjinsan retains the official ten-minute pending window
from the returned login response, rather than terminating it after five minutes.
Read-only polling and a rejected duplicate Connect do not replace the current link.
After expiry, interruption or an abandoned browser attempt, begin a fresh attempt
from Tenjinsan rather than reopening a saved provider page. A pending-window regression
does not prove that a provider-side account-selection error is resolved; that requires
the user's live browser verification. The official deadline is defined in the
[account processor](https://github.com/openai/codex/blob/687a119f0fcaace47e1f1abcc77cec6c813fd6da/codex-rs/app-server/src/request_processors/account_processor.rs).

Lifecycle and process locks serialize credential-writing tools across instances. A
supervisor owns the process lock until the child is reaped, including after API-parent
death. A process that ignores stdin closure is covered by a parent-crash regression.
This is POSIX-only; force-killing the supervisor itself is not a verified recovery case.

Backups exclude connection state and tool homes. Observed identity is removed from
historical setup/analysis records while distinct destination cache identities remain
distinct through private per-capture aliases. Restored grants remain non-authorizing.

## One-fresh-study execution guard (TEN-27)

This opt-in guard is **not enabled by route eligibility or sign-in**. Both the API
and worker must run the reviewed checkout with the same explicit
`STUDIO_LIVE_STUDY_TARGET` JSON configuration. It contains `authorizationId` (a fresh
UUID), `studyId`, `setupRevisionId`, the exact account-reported `model`, and
`sourceHash` (the reviewed synthetic document's edition hash). These are target
identifiers, not credentials or an authentication token. Never put native tokens
or provider keys in this configuration.

Prepare only a fresh synthetic document and draft setup first; **do not Send**.
Arming refuses any study with an existing transmission grant, job, interview, or
more than one setup. The setup must select managed ChatGPT, match the exact source
hash/model and carry the provider-managed destination/policy. No other provider or
model is substituted. The immutable authorization binds the complete setup,
including source scope and observed destination identity. A different current
setup, changed configuration, missing authorization, uncertain counter or unknown
provider outcome stops the guarded work; it never falls back to an unscoped worker.

The durable guard allows at most **20 reserved application attempts across all jobs
in this study**. Prepared reservations, schema repairs and approved retries all
consume the same allowance. Reservation runs in the existing SQLite immediate
transaction and checks both per-run counters and attempt metadata using the normal
run/attempt contract. Restarting with the same configuration preserves the count;
a different authorization ID cannot re-arm/reset the study. Other studies retain
their existing limits. The one-study ceiling still does not bound provider-internal
requests or cost.

Configured workers filter claims before recovery can alter old jobs, filter startup
handoffs/completed lessons, and select only this study's queued outputs. They check
the durable count before work and stop on exhaustion/unknown outcome. Workers
emit one `live-study-scoped` JSON event after validating the target and counters,
before recovery. It includes only the process ID, attempt limit and reserved count;
it contains no account, model, source or target payload. Match its process ID to
the reviewed checkout. This event does not prove other processes are excluded.
Workers
without explicit target configuration skip the guarded study, and Send refuses a
guarded target without its matching execution mode. The guard does not approve a
brief, outline, review or publication: those actions remain deliberate and separate.
In particular, a no-publication authorization must not be expanded by this guard.

Guard records, shared accounting and retirement decisions are included in logical
backups. Restored shared budgets are inert: their spent totals remain readable but
cannot authorize new work. A standalone guard without a shared ledger blocks logical
backup rather than silently losing its cap. Logical schema 11 requires the ledger
table manifest; older schema-10 archives are refused rather than silently upgraded.
Scoped startup will not retrofit authorization onto
restored/historical jobs. Do not delete guard records or
lower/reset old job budgets to recover allowance. Deploy the reviewed version to
every process accessing the guarded library; an older checkout is not a verified
guarded runtime. Do not restart a general worker against old data as a readiness
probe.

This mechanism has offline fixture verification only until independent review and
a later authorized live prerequisite check. `gpt-6-luna` was reported by the local
account as an offered model; the label is not a speed or full-stage eligibility
guarantee. No source, grant, Send or real generation is created by installing or
testing this code. A later live attempt still needs the exact model/source/target
review and explicit Send, and must stop rather than retry an unknown outcome.

### Shared recovery budget (offline-reviewed deployment required)

Multiple approved targets for one owner/source use a single cumulative authorization,
not a fresh 20-call allowance per target. `storage.liveStudyBudget.adopt(...)` requires
the owner, source hash and **all** existing guarded targets for that scope, each with
its exact immutable setup hash and expected spend. Adoption is atomic and refuses
queued/running jobs, prepared/dispatching attempts, unknown outcomes or count mismatches.
It creates an immutable membership and retirement record for each adopted target;
the original setups, grants, runs, jobs, attempts and guard rows are not rewritten.
Repeated identical adoption cannot reset spend. Unrelated sources retain 64 calls.

Adoption and status count the same complete owner/source attempt scope used by the
reservation trigger, not only enrolled targets. Unguarded same-source reservations
therefore refuse adoption before a ledger is written; they are not silently ignored
or charged to an unreviewed authorization. The operator must resolve that scope
uncertainty through a separate reviewed plan. Once an owner has a budget, arming
another unbudgeted guard is refused even for a different source; ordinary unrelated
unguarded work retains its existing limit outside the migration-adoption window.

For example, adopting targets with 0 and 3 reservations starts the shared ledger at
3/20. The retired targets cannot Send/resume, enqueue, claim, preflight or dispatch,
even if an old target is explicitly configured. Their historical consent records
remain visible as evidence, not effective permission. Database triggers also block
retired job claims/dispatch, reservation refunds and removal of execution history.

A fresh target requires a separate exact approval with `budgetId` and `attemptLimit`
in its `STUDIO_LIVE_STUDY_TARGET` descriptor. `approve({ ownerId, target })` binds its
immutable setup, source, provider/model and destination and requires the limit to
equal the available shared remainder (17 in the example). Reused or independently
configured 20-call targets in that owner/source scope are rejected. Only one future
target approval is admitted; repeated replacements are not automatic recovery.

The existing immediate reservation transaction inserts the attempt and increments
the shared ledger through a database trigger, alongside the per-run/per-target
counters. Failure rolls back the whole transaction; separate processes cannot
reserve an 18th additional call. Failed, cancelled or repaired work is never refunded.
Runtime counter discrepancies and unknown outcomes stop work. The job view shows the
shared remaining/total allowance and retired status; startup logs report the effective
target limit and, when shared, cumulative spend. This remains an application-attempt
limit, not a currency or provider-internal request cap.

Do not activate this policy in a real library until the migration, retirement decision
and exact remaining allowance have been independently reviewed. A new model/destination,
new target and Send still require their own deliberate approvals. No account reconnection
is needed merely to retire a study, and no old worker should be restarted to test it.

Migration 0018 fences owners with pre-existing guards before any new work can start.
Send/arming/claim/reserve/dispatch stay blocked until all those guards are adopted.
Deletion cannot remove protected source/project history or bypass an unresolved
barrier. Follow the exclusive SQLite/WAL-safe procedure in
[BACKUP-RESTORE.md](BACKUP-RESTORE.md#guarded-library-policy-upgrade); do not launch
the old scoped API/worker between migration and adoption.

## Verification status

Network-fenced executable fixtures exercise the production protocols, Setup/Send APIs,
worker adapters, terminal/schema validation, persisted successful analysis, malformed and
incomplete responses, revocation before/in flight, model refusal and restore redaction.
The browser journey reaches completed analysis for both providers at three viewport sizes.
This is protocol and persistence proof, not live provider eligibility, semantic quality,
cost, every-internal-request accounting or a full teaching/publication study proof.

The user must perform real sign-in separately. Authorized live studies, Claude eligibility
and original all-three TEN-21 completion remain outstanding. TEN-1 F4 is unchanged.

The historical questions receipt from the first live synthetic attempt retained only
an unavailable classification, not the native reason. It cannot prove a provider
outage or a schema rejection. A later source-based regression found the optional
citation field incompatible with native strict mode and now persists valid cited
questions through application-validated JSON. New terminal receipts retain only
allowlisted error categories, never native error messages or response details. The
old live receipt is not rewritten and requires a parent/user-owned retry decision.
