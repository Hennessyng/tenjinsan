# TEN-35 · Early capability decision and final sizing — offline only

**Blocked before probe. Authorized live attempts: 0.** This is a proposed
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

`tests/acceptance/ten35-sizing.test.ts` adds a hypothetical base64 PNG item
to a local text input in a fixture-only JSON-RPC frame including model, prompt,
schema and newline. No image enters a text field. Current input remains text only.

| Synthetic PNG | Raw bytes | Encoded | Frame | Versus 32,000 bytes |
|---|---:|---:|---:|---|
| 8 × 8 | 140 | 188 | 511 | Below; still unsupported |
| 160 × 160 | 25,828 | 34,440 | 34,763 | Over by 2,763 |

The 323-byte framing overhead applies only to these examples. Actual transport,
image accounting, output limits and live support are unknown. Require independently
reviewed evidence for route/model/build, serializer, counter, pixel limits,
certificate expiry and invalidation on change before proposing real admission.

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
