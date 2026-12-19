# TEN-35 · Early capability decision and final sizing — offline only

**Live launch on hold.** The [revised one-turn observation](TEN-35-bounded-test-proposal.md)
supersedes the early two-call proposal below. Only that fixed synthetic test
waives exact metering; its check is local. No recovery or downstream authority.
The remainder records the original offline evidence and a proposed
new-work policy, not an implementation, permission, or change to TEN-26.
See [the current connection rules](LOCAL-SUBSCRIPTIONS.md) and the
[separate bounded synthetic test proposal](TEN-35-bounded-test-proposal.md).

## What the existing evidence establishes

TEN-28 examined [Codex source at rust-v0.164.0](https://github.com/openai/codex/tree/6aaac694803004a63c6f393d153c96d22521a6b9),
not an installed build. The local turn differs from the transformed, serialized
provider body. The evidence does not establish a supported exact preflight meter, hard output
bound, effective context, image protocol, retry count or current quota. The
two-window ordering and interruption traces used synthetic capacity. Neither
those traces nor a model listing qualify a production certificate.

Current strict admission is synthetic-only. The managed text input and its
counter cannot admit images. Keep the 32,000-byte ceiling, generic 64-attempt
ceiling and every tighter route, study and shared restriction. An attempt is
an application dispatch, not a guarantee of one provider operation or price.

**No admission or consent.** `inventory-2-assets` retains spine XHTML image
occurrences on the immutable normalization. Manifest-only lookup, 256 occurrences
maximum, 1 MiB per hashed PNG candidate, 8 MiB cumulative. No decode, OCR, remote
fetch or blank/decoration inference. Signature and media checks do not prove safe
pixels. Unsafe, missing, unsupported, oversized and unreviewed remain partial.
Non-EPUB visuals, inline diagrams and regions remain open.

`offline-recovery-1` freezes a local selection against edition, normalization,
occurrence and bytes. Interpretation and checking a synthetic candidate with its
image are distinct. No decision authorizes downstream representation use or
dispatch. `local-history-1` persists review and correction records and local
notes. Setup pauses on a note, rejects stale requests and unresolved work,
and invalidates old grants. Finish and abandon both leave partial coverage,
retain notes only in prior Setup history and require fresh Setup. Hosted
recovery is read-only. Archive 13 preserves history, not authority. These
controls do not produce an independently checked, accepted representation.

## Installed build: stable schema only (2026-12-17)

The launcher timed out. With an isolated empty home and environment, the
native Darwin arm64 executable reported `codex-cli 0.162.1` via `--version`.
`app-server generate-json-schema --out stable` succeeded despite an alias
warning. This identifies the inspected executable, **not** the binary selected
by the application or a working provider route. No turn or account query ran.

| Offline artifact | SHA-256 |
|---|---|
| Native executable (inspection record) | `74c6a6d263f40d65f99c27a815275f5b4ed0bcc2baecc396b4cf3255498bdfc0` |
| `stable/v2/TurnStartParams.json` | `583aff13e7a2da43fbb0150e0edc3c73171f374f0aa745dddba256166988a005` |
| `stable/ClientRequest.json` | `f75203a3d8fbe013035377ccb976103721abf46d4b267fb7b5b35f351ab4f399` |

- **Input.** `ClientRequest.json:7631–7645` maps `turn/start` to `TurnStartParams`.
  The latter requires `threadId` and an `input` array of `UserInput` items
  (806–811, 904–907). `type: "image"` requires a string `url` or `fileId`
  (`anyOf`, not exclusive); `type: "localImage"` requires a string `path`.
  Both allow optional `detail`: null (default), `auto`, `low`, `high` or
  `original` (262–270, 574–656). Neither declares a raw byte field. A string
  constraint does not demonstrate data-URI handling or inline delivery. These
  references are not substitutes for the reviewed inline bytes required here.
- **Counting.** The stable client requests showed no method to count exact
  input tokens before dispatch. `account/usage/read` accepts an optional `threadId`
  for estimated thread usage rather than account activity, not a proposed turn
  (`v2/NullableGetAccountTokenUsageParams.json:12–23`). `account/rateLimits/read`
  is not a token meter. `thread/tokenUsage/updated` reports last and total
  usage with a nullable context window (`ServerNotification.json:7426`,
  `v2/ThreadTokenUsageUpdatedNotification.json:4–44`). None proves future fit.
- **Output.** `TurnStartParams.json:819–821` describes `outputSchema` as a
  constraint on the final message. The declared turn parameters expose no
  hard output-token ceiling. Reported output tokens do not enforce one.
  The schema alone establishes neither downstream serialization nor capacity.

## What the offline measurements count

From the repository root, with the installed project dependencies and Node 24.19.0:

```sh
node --experimental-transform-types tests/diagnostics/ten35/measure.ts
```

The [worksheet](../tests/diagnostics/ten35/measure.ts) needs no input. It adds
one inline base64 PNG item to the [local text input](../packages/contracts/src/local-wire.ts#L23-L46)
in a hypothetical JSON-RPC request. Each total includes method, ID, model,
instruction, schema, JSON escaping and final newline, measured in UTF-8 bytes.
The second request carries the same original and a separate invented candidate
object, not an observed response. No file reference, URL or upload is involved.

| Synthetic PNG | Raw → base64 bytes | Interpret | Check | Excess over 32,000 (each) |
|---|---:|---:|---:|---:|
| 64 pixels (8 × 8) | 140 → 188 | 511 | 632 | 0 / 0, still unsupported |
| 25,600 pixels (160 × 160) | 25,828 → 34,440 | 34,763 | 34,884 | 2,763 / 2,884 |

Add 323 bytes to base64 for interpretation; add 415 plus 29 candidate bytes
for checking. These are complete **fixture** frames only. The [managed turn](../packages/providers/src/local-codex-dispatch.ts#L89)
includes a thread ID; the [legacy estimate](../packages/providers/src/local-tool-request.ts#L6-L34)
adds 2,048 bytes to serialized tool input. Neither that pad nor the fixture
measures the transformed provider request. Image and text token counts, actual
output, reasoning, protocol, pixel limits, context and quota remain unknown.

Do not combine these numbers with the [diagram rehearsal](../tests/diagnostics/ten35/README.md):
its 256 × 160 one-bit PNG and [stage JSON](../tests/diagnostics/ten35/frames.ts#L23-L33)
produce 8,062 / 8,257 bytes, not these RPCs. Its visible example key is not the
independently sealed variant in the alternative proposal. That proposal's
exception for unknowns is neither adopted here nor sufficient for strict Send.

## Proposed early proof: synthetic only, not executable today

1. **Scope.** One approved local managed ChatGPT destination, one exact account,
   model and installed build, one fresh isolated context per stage. One frozen
   synthetic 8 × 8 grayscale PNG (the 140-byte fixture above), one occurrence,
   no metadata. Freeze its digest, expected observable properties, task, schema
   and rubric before use. The 160 × 160 case is a local refusal control only.
   No private assets, book text, alternate provider/model, separate upload,
   URL, path, tools, prior conversation, answers, searches or other reader data.
2. **Two separate payload approvals.** Interpretation: one inline original
   image plus fixed instruction and output schema for observable properties and
   uncertainty. Check: the same image plus the exact bounded candidate, fixed
   comparison instruction and verdict schema (supported, contradicted or
   uncertain with reason). Treat both inputs as untrusted data. Review the
   second exact payload after the first result; no check on a missing result.
   A second model turn is not independent human review. The fixture RPC is
   not a supported wire schema; neither real envelope has been measured.
3. **Bounds.** At most one interpretation and one validation attempt total;
   zero repairs, retries, extra probes or fallback calls. Require two available
   reservations before starting, then recheck each atomically before dispatch.
   Each full serialized request must fit 32,000 bytes and every stricter limit;
   measure UTF-8 framing, escaped instructions/schema, encoded pixels and
   candidate, plus transformed provider body and transport overhead separately.
   Require certified image/pixel accounting, all text/tool/context overhead,
   enforceable output and reasoning bounds, and input plus reserved output
   within verified context. No token or pixel capacity is inferred from the
   fixture's `512` output setting. Unknown values or uncontrolled replay block.
4. **Before any call.** Obtain independently reviewed support evidence, exact
   guard and budget approval, separate implementation authority and successful
   server/worker refusal tests. Bind a trusted server-issued proof record to
   owner, installation, account, destination/endpoint, model, client binary
   digest, protocol, policy, serializer, meter, schemas, limits, source digest,
   stage and approval. These real values are **unset**. Require signed provenance,
   named reviewer, issue/expiry times and explicit retention terms. Proposed
   lifetime: this proof only, through the earlier of stated expiry, revocation
   or stage completion. Reject browser, forged, test-only, expired or mismatched
   evidence. Any binding change invalidates the record, including after restart.
5. **Evidence and stop.** Require a separately authorized secret-free transport
   observation of array input, `store:false`, `stream:true`, omitted unsupported
   fields, exact inline shape and destination. Retain only approved digests,
   versions, sizes, counts, reservation IDs, terminal/usage status and independent
   comparison verdict; no raw bodies, credentials or trace dumps. Stop on refusal,
   cancellation, drift, quota loss, missing usage/terminal, failed comparison or
   growth. Preserve uncertainty and prior charges; never refund or auto-replay.

Even success proves only those synthetic exchanges. **Private recovery allowance
under this proposal: zero.** A new exact source/asset/region, category, retention,
recipient and cumulative recovery/check plan needs separate approval before any
private work. Independent original inspection must settle losses before final
sizing. No manual replacement, inherited grant or retroactive authorization.

## Final sizing worksheet and restart (offline only)

`sizeJourney` takes remaining calls, not historical calls. Supply disjoint prior
probe, recovery, validation, other and uncertain attempt counts. The worksheet
uses the smaller of 64 and a supplied shared cap. An unknown shared allowance
makes remaining headroom an upper bound only. It never grants admission.

The [worksheet](../packages/generation/src/journey-sizing.ts) models two attempts
per call including one possible repair. This is **not** the early proof's terms.
It cannot express zero repairs per stage. Count interpretation
and validation separately per outstanding image. Count every packed window,
parent, root and original check. Later work is the greater of 12 attempts and
the itemized graph, selected-ID follow-ups, brief, outline, per-section reread,
combined lesson/glossary and visual check. Supply separate glossary, translation,
extra checks or other calls as `additional` when not bundled. These are scenario
assumptions, not verified stage maxima. Reading measurements are local serialized
bytes, fixture input counts and output ceilings. Companion samples are supplied
per stage; absent samples remain unknown. Measure extraction, index and search
resources separately. Do not infer live transport, repair fit or output quality.

| Synthetic scenario | Prior | Cap | Reserve | Shortfall |
|---|---:|---:|---:|---:|
| 23 measured reading calls, two sections, one follow-up | 1 | 64 | 66 | 3 |
| Same counts plus one pending image and check | 5 | 60 | 70 | 15 |

Arithmetic: `4 × remaining images + 2 × remaining packed calls + max(12,
2 × later calls)`. Both examples use ten later calls. The second is a hypothetical
stress case, not a private allowance or a measured validation payload. Under the
early proposal count only two proof slots, not four. At final review enter actual
prior proof/recovery/check use once, including uncertainty, and zero outstanding
images for completed recovery. Never add both reservations and spent calls for
the same work. Keep simultaneous outstanding commitments in the remaining ledger.

BI-03 line 446 records a different historical lower bound: ≥15 windows and
≥106 reservations for **partial** text (≥42 above 64 before prior use). Do not
apply TEN-28's earlier `4W+16` estimate to the later batched path. Neither that
estimate nor these small scenarios measures the recovered benchmark.

Final review requires actual accepted representations, fresh measurements for
all requests and repairs, reviewed meter and route evidence, current shared usage,
separate policy approval and explicit reading consent. Early review cannot supply
these. Unknowns or growth stop progression; no automatic retry or increased cap.

`readPackedOffline` optionally creates an exclusive, owner-only SQLite file in a
trusted disposable synthetic directory. Reopen the same file with `mode: "resume"`.
Each new position commits before the callback. Only a matching recorded reply
can be reused. A missing terminal, changed input/usage or changed request stops
the sequence. The per-invocation limit pauses before new work; it is not a budget.
The file contains synthetic replies, not just hashes. Never use private inputs,
copy it into a library backup or treat it as a live ledger. Discard with the
fixture. Production cancellation, consent and atomic shared reservation remain
separate requirements.

### Growth and cumulative accounting

The [scenario tests](../tests/diagnostics/ten35-measure.test.ts) compare independent
snapshots, not successive purchases. Each starts with five charged attempts:
one probe, one interpretation, one validation, one other and one uncertain.
The shared cap of 60 is already tighter than 64. Both ledgers count the same
five prior attempts here, so subtracting other shared holds and then prior use
from 60 gives the smaller remaining allowance. This shortcut does not apply
when ledgers cover different attempts; calculate each separately. No retry credit. With no
grouping and one finding batch, five windows mean five maps, one synthesis,
five omission checks and six finding checks. Seven later calls include one
ID-only adaptation and one section. Each remaining call has one repair slot.

| Snapshot | Other holds | Remaining | Reserved | Shortfall |
|---|---:|---:|---:|---:|
| Completed recovery, one section | 3 | 52 | 48 | 0 |
| Second section | 3 | 52 | 54 | 2 |
| New revision: sixth window and one new image/check pair | 3 | 52 | 58 | 6 |
| Competing commitments only | 8 | 47 | 48 | 1 |

The [historical formula](../packages/generation/src/whole-book-budget.ts#L22-L31)
at one batch gives `2 × (2 × 15 + 1 + 16) + 12 = 106`. The 15-window input
is historical, not re-extracted. Neither a zero scenario shortfall nor this
lower bound measures the final book. Actual repair frames, accepted recovery,
current balances and separate local extraction/index/search resource use are absent.

## Decision and coverage gaps

**Early only (F5/F9).** The proposal above requires a new image-only authorization
category for interpretation and a separate image-plus-candidate category for
validation. No reading permission. Do not implement either against the current
[capacity gate](../packages/providers/src/request-capacity.ts#L5-L68): it requires
`synthetic-offline / legacy-tool-input-pad-1 / unverified`. There is no signed
issuer, expiry or real scope there. A model listing, short success, post-turn
usage or generic tokenizer cannot supply those facts. Reject unknown meters;
do not relabel evidence. Require independently verified inline transport and
new serializer/counter bindings before any separately consented proof attempt.

**Final only (F1/F3/F8).** After independently accepted recovery, freeze the same
edition, ordered original spans, accepted representations and revision digests.
Review original text, recovered text and selected derived context as distinct
categories, excluding images. Require a fresh signed record with the early
binding fields, now scoped to this plan and its exact categories, expiring on
completion, stated expiry, revocation or any change, whichever comes first.
Bind every stage and repair to the same reviewed version set on server and worker.
Recompute all stages above, including grouped parents, all selected checks and
later work. For **each** applicable ledger compare prior charges + disjoint
holds + remaining reservations against its own limit. Unknown or insufficient
means stop. Present any necessary replacement limits as exact old/new values
with affected ledgers and evidence for separate approval, implementation and
verification before a new Send. There is no defensible replacement number or
verified route binding for the build, protocol, meter or certificate. A declined or pending
decision keeps all limits and grants unchanged. No substitute book, reduced
verification, human replacement text, fallback route or cost/time guarantee.

**What the ordinary paths demonstrate (F2/F4/F6/F7):**

- [Server Send](../apps/server/src/whole-book-capacity.integration.test.ts) without
  injected evidence returns `capacity-unknown` and unsent ranges before a grant,
  job or attempt. [Browser evidence](../apps/worker/tests/ten35-boundaries.integration.test.ts)
  fails the [strict decision shape](../apps/server/src/study-setup-decision.ts#L17-L20).
- [Normal entry points](../apps/worker/tests/normal-entrypoints.integration.test.ts)
  accept a trusted **injected synthetic** fixture through seven scripted text
  turns to interview, not the final journey. They refuse missing or foreign-model
  worker evidence. The [reopen tests](../apps/worker/tests/ten35-boundaries.integration.test.ts#L48-L101)
  preserve completed jobs and reject a
  different provider, destination or capacity ID, empty evidence or zero output
  limit before dispatch. A same-ID counter reporting context exhaustion stops
  with `capacity-limit`. This is remeasurement, **not** proof of meter identity:
  [ID comparison](../packages/providers/src/inference-policy.ts#L43-L54) cannot
  authenticate a permissive replacement, forged provenance or expired certificate.
- [Downstream overflow](../apps/worker/tests/adaptive-plan-downstream-overflow.test.ts)
  and [shared-budget concurrency](../packages/storage/tests/shared-budget-concurrency.integration.test.ts)
  exercise existing controls separately. They do not prove a combined recovery
  ledger. Require atomic current-balance checks and unique reservation identity
  before each dispatch, including after restart. Reuse completed receipts only;
  retain unknown charges pending explicit eligible retry or stop. Pause on
  growth, missing terminal/usage, expiry, cancellation, quota loss or revocation.
  A revised source requires fresh review, not edits to a signed plan.

Still required: under separately approved new policy, demonstrate real signed
positive and forged, expired, changed-meter and cross-version negative controls
on both paths, plus independently reviewed exact-route evidence and positive
same-book completion. This investigation does not release those obligations.
