# Exposed local development audit

Use only on the explicitly authorized, ignored, regular, single-link EPUB at the repository root. Never enter its name in a command, log, screenshot, ticket or chat. Use an unrecorded local zsh terminal in a trusted checkout, with existing Node 24 dependencies and a private unsynced system temp directory. No CI. The hidden prompt accepts the exact basename, not a path or glob.

```zsh
(
  unsetopt xtrace verbose
  unset TEN28_EPUB TEN29_EVIDENCE_ROOT NODE_OPTIONS NODE_DEBUG
  ulimit -c 0 || exit 1
  umask 077
  runtime=$(whence -p node) || exit 1
  read -rs 'TEN31_SELECTION?Approved root basename: ' || exit 1
  export TEN31_SELECTION TEN31_LOCAL=yes HOME="$TMPDIR"
  "$runtime" tests/diagnostics/ten31-private.ts --local-exposed-only 2>/dev/null
)
```

The launcher itself invokes `/usr/bin/sandbox-exec` with networking denied, repository writes denied and writes restricted to disposable scratch. It never retries directly. A denied-read sentinel additionally detects accidental direct execution of the private helper; it is not independent sandbox attestation. The child gets the selector over stdin, uses read-only input and disposable SQLite storage, checks file identity and never runs OCR or a provider. Output is limited to fixed integer fields. Exit 1 means refusal or failed measurement; exit 2 is a measured refusal, never permission to run. Check `cleaned=1`. After an abnormal parent termination check for leftover `disposable-*` directories. Do not share raw diagnostics or the DB.

## Managed ChatGPT execution requirements

**TEN-31 strict execution is unavailable.** Keep local managed ChatGPT as the only route. Do not substitute an API key, another model or provider, or the [ordinary summary policy](APP-SUMMARIES.md). No pilot is authorized. Reopen feasibility only when supported evidence for the exact managed route is available. All of the following are required:

1. **Current status and identity.** Verify the same local installation, account, connection revision, destination, offered model and client build. A listing is not evidence of entitlement or capacity. The [stored-status diagnostic](TEN-31-stored-status.md) is fixture-only. [Session status](../packages/storage/src/subscription-login.ts#L32-L65) can expire pending state; [dispatch preflight](../packages/providers/src/subscription-preflight.ts#L49-L68) refreshes it. Neither is a substitute for a supported, non-mutating status check.
2. **Meter before sending.** Require a supported local counter for the complete transformed input, including instructions, schema, tools, framing, images and repairs. Verify each request against the smaller of 32,000 bytes and the route limit. Input plus reserved output and reasoning must fit the verified context. The [capacity check](../packages/providers/src/request-capacity.ts#L23-L68) accepts only synthetic evidence with unverified downstream behavior. It is not a live meter.
3. **Enforce limits before generation.** Require hard output and reasoning bounds, controlled retries and continuations, known quota and cost exposure, and terminal usage reconciliation. Stop on unknown usage or outcome; never replay or refund automatically. [Application attempt limits and post-response checks](LOCAL-SUBSCRIPTIONS.md#current-execution-contract) cannot enforce these provider limits.
4. **Prove image support separately.** The [managed serializer](../packages/contracts/src/local-wire.ts#L23-L46) currently supplies text only. Require supported inline image transport, pixel and token accounting, verified destination and retention behavior. The [early synthetic proof](TEN-35-recovery-offline.md#proposed-early-proof-synthetic-only-not-executable-today) requires separate approval for interpretation and validation, with no retries or fallback. It cannot authorize private assets. Require independent original review before final sizing.
5. **Review and grant.** Bind reviewed evidence to the exact route, build, policy, serializer and meter; invalidate it on change or expiry. Verify the [current plan and capacity binding](../packages/providers/src/inference-policy.ts#L13-L54), remaining shared allowance and explicit spending approval. Require an [active transmission grant](../packages/contracts/src/lineage.ts#L100-L145) matching owner, installation, setup revision, purpose, destination and authorized categories. [Dispatch authorization](../packages/providers/src/authorization.ts#L35-L76) must still pass. A previous grant or offline result cannot authorize a new send.

The worksheet below estimates **application attempts**, not available quota, confirmed prices, provider requests or permission. A larger projection changes none of these requirements. Independent v1.1 evaluation and release decisions remain separate.

## Offline large-budget worksheet

`worksheet` in `tests/diagnostics/ten31-scenarios.ts` takes windows, grouped, images, sections, followUps, batches, budget and prior. The last two monetary-looking quantities are **attempt counts**, not money. Use disjoint prior charges including uncertain sends. No plan or certificate is issued. The active cap remains 64. Neither 1,024 nor 2,048 is a proposed configuration. Gaps assume zero prior charges, not verified availability.

| Initial application calls (one repair slot each) | Base | Stress |
|---|---:|---:|
| Image recovery / validation | I / I | I / I |
| Map / parent / final | W / P / 1 | W / P / 1 |
| Omission / window findings / final citation checks | W / W / 1 | W / 4W / 4 |
| Graph / follow-up / brief / outline | 1 / 0 / 1 / 1 | 1 / 1 / 1 / 1 |
| Reread / lesson with glossary / visual check | 1 / 1 / 1 | 2 / 2 / 2 |

P is zero for ordinary packing or at most two windows; otherwise ceil(W/2). Per-stage `*Calls` fields describe grouped stress. The separate hypothetical early synthetic proof has two calls and **no** retries, is not included in these totals and is not authorized. Neither scenario covers arbitrary extra sections, translation calls or provider-internal retries.

`measuredMessages` counts three surrogate local inputs per window: map, representative omission and one representative findings check. Byte sums exclude the legacy 2,048-byte pad; peaks include it. `repairOverflows` counts padded samples exceeding 32,000 after one escaped invalid-JSON repair prefix. Other repair shapes, remaining checks, companions and image frames are unknown. The root floor counts only mandatory references and empty structural fields for the current parent layout (zero means not applicable); the preview assumes that same layout. An oversized floor rules it out, not other future designs.

There is no supported live preflight in this worksheet. See [TEN-35](TEN-35-recovery-offline.md): the synthetic capacity counter does not certify transformed provider frames, image transport, context, enforceable output, token usage, quota or prices. Before any probe obtain reviewed route-specific evidence and separate approval for transport, limits, retention and budget. Private recovery, independent original review, final sizing, consent and v1.1 custody remain separate gates.

## Recursive structural trial (offline-covered-reduction-2)

The same sandboxed command also repacks byte-shaped inputs with 2,048 additional bytes reserved for repairs on each map and representative omission and finding check. The ordinary preview defaults to zero extra bytes. The trial retains the 32,000-byte limit, the existing framing pad and the 128-window ceiling. A failed trial is not a zero-cost plan: require `recursiveValid=1` before interpreting sizes or projections.

The trial covers every nonempty normalized block in order with contiguous UTF-16 ranges. Zero-length markers, omissions and image records remain bound through the source revision; they are not recovered prose. The local ledger binds the source, section memberships, measurements, ordered slices, omission identities and version. Each reduction consumes up to three adjacent children once; lone tails carry forward. A single root must span the complete range sequence within five levels and 255 nodes. The disposable receipt check pauses before the root, reopens to finish one node, then reopens with zero new work. This detects stale or inconsistent local state, not a coordinated rewrite of the whole ledger or semantic loss.

The runtime schema rejects a whole child above 6,000 bytes, measured as UTF-8 of the JSON object escaped inside a JSON string (excluding the two outer delimiters). This includes summary, citations, qualification references and omission binding. The limit is not a token count. Synthetic children fill the boundary with Japanese text and escapes. Invalid Unicode, blank fields, missing or changed references, gaps, duplicate children and oversize inputs fail rather than truncate. Leaf references bind exact source range bundles; higher references resolve through immutable child receipts, not repeated copies of restriction text. These are structural references to synthetic evidence, not reviewed book claims.

`recursiveRoot` measures the reduction request. `recursivePeak` includes both generation and checks. Each support and omission request includes the proposal and all children. The offline serializer includes the trial's instructions, generated JSON schema and framing pad. `recursiveRepairPeak` measures an invalid-JSON repair example across reductions and checks. `recursiveHeadroom` is 32,000 minus the larger of the reduction/check peak and representative leaf peak, before repair. The 2,048-byte repair reserve does not prove arbitrary repairs fit. Refuse growth rather than removing evidence.

For W windows, R reductions including root and B batches, charge W maps, R syntheses, W original omission checks, B × (W+1) original findings and citation checks **plus 2 × R × B** for separate support and omission checks. Each scheduled call gets one repair slot. Base uses B=1, stress B=4; both keep all image and companion charges. The batch numbers represent capacity reservations, not model verdicts. Only local structure and request sizes are checked. No model runs, semantic support, transport fit, price, quota or admission follows. Run `node_modules/.bin/vitest run --maxWorkers=1 tests/diagnostics/{ten31-child,ten31-tree,ten31-private,ten31-budget}.test.ts` with private selectors unset.

## What the numbers mean

- `matches` compares nonempty spine prose after whitespace compaction. The production inventory also checks normalized boundaries. Both use the same XML/archive primitives. `imageOnly` denotes image references with no eligible prose, not verified image meaning. Image declarations count resources, not uses.
- Compare only ordered, non-limited partitions. Ordinary, adjacent-heading and cross-heading comparison use byte-shaped substitutes with a synthetic byte-token convention. The comparison retains section membership, not dispatch authority. No live meter or guarantee that parent, final, repair or transport envelopes fit.
- For W windows and B finding batches, reserve two attempts per job: W maps, W omission checks, (W+1) × B finding checks, one synthesis and, for grouped plans with more than two windows, ceil(W/2) parents. B=1 is optimistic; `fourBatchTotal` uses four. Add four attempts per image occurrence including validation and repairs, plus at least 12 companion attempts. `twoSectionTotal` models two sections and one follow-up. Prior spend is unknown; zero is only a best-case assumption against 64. No reuse discount. Pending images block early feasibility regardless of estimates.
- The command persists and reloads a local index, resolves all passage offsets, and samples up to 24 evenly spaced prefixes of at most 256 UTF-16 units. Source-ID hits in the first 20 results measure self-retrieval, not semantic quality or bilingual recall. Related hits are not unique. Graph candidates remain unverified even when their evidence resolves.

### Text-only impossibility check

`textBytes` sums UTF-8 bytes of every included normalized block, without separators. The current route must carry each block in full across its uncompressed map requests. Even allowing the entire 32,000-byte request for text, `minimumWindows = ceil(textBytes / 32000)`. Ignore all images, parent jobs, metadata, escaping and prior use. With one finding batch, the current full-route reserve is still at least `2 × (W + W + (W + 1) + 1) + 12 = 6W + 16` attempts. Eight windows exhaust 64; nine cannot fit. `impossible=1` proves reservation failure for this route; zero does not establish fit. This is not a prediction of actual calls or a bound on a different protocol.

`ten32`–`ten46` are prerequisite indicators only. Zero means missing or blocked, not necessarily a product failure; one never means acceptance.

| Check | Local requirement |
|---|---|
| 32 | All nonempty prose matched, no detected loss, and remaining entries accounted for as declared image-only. Blank, mixed-omission and missing entries do not qualify. This says nothing about image meaning. |
| 33 | Complete coverage without unresolved recovery |
| 34 | Ordered grouped partition within modeled budget |
| 35 | Admission, meter, prior ledger, price and complete envelopes |
| 36 | Feasible reading with analyses and attempts |
| 37 | Reading and evidence reports, not human fidelity scoring |
| 38 | Stored index and navigable passages |
| 39 | Always zero without independent keyed evaluation. `selfQueries`, `selfLexicalFound`, `selfHybridFound`, `selfVectorFound` and `ten39SelfProbe` are lookup diagnostics only. |
| 40 | `graphIntegrity` checks nonempty stored candidates and their exact evidence locations. `ten40` also requires reviewed edges; this command cannot accept them. |
| 41 | Always blocked: exposed input cannot certify quality under v1.1 |
| 42 | Reviewed evidence, graph and questions |
| 43 | Answers, brief and outline following orientation |
| 44 | Directed lesson and privacy review, not visual acceptance |
| 45 | Publication and two artifacts after prior checks |
| 46 | Always blocked: separate authorized release proof |

Synthetic controls only: `node_modules/.bin/vitest run --maxWorkers=1 tests/diagnostics/ten31-private.test.ts tests/acceptance/ten39-ranking.test.ts`. Leave private selectors unset.
