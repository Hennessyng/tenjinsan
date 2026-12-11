# Question evidence reference contract

`question-evidence-refs-v1` is a **questions-only provider wire format**. It is not
a replacement for `DiscoveryDraft` or the strict source, lineage and choice domain
rules. Lessons, outlines and their contracts are unchanged.

## Mapping

```text
approved setup + successful analysis + normalization + context
        -> immutable bound evidence catalog
        -> provider: {version, binding, groups, lenses}
        -> exact reference lookup + application revision identities
        -> DiscoveryDraft + generateQuestions (unchanged)
        -> existing immutable question persistence
```

Every wire object is strict. A lens contains its existing choice text, logical ID,
group, goals, bounds and options, plus a nonempty `evidenceRefs` list. Each complication
is `{label, evidenceRefs}`. The wire has **no** `revisionId`, `sources`, quote text,
range, page label or alternative citation object. A legacy quote-bearing answer is
incompatible; it is never converted by comparing its quotes or locations.

The binding is SHA-256 of the version, parsed immutable setup, parsed successful
analysis, parsed normalization and exact context revision. A reference is `evidence-`
plus SHA-256 of that binding and the exact stored span. Changing setup/study, source,
approved analysis content, normalization or context changes the reference namespace.
Only the server's current approved catalog is authoritative; a provider cannot send
its own catalog or approved-content hash. The catalog and its returned records are
runtime-frozen so callers cannot retarget a reference after schema construction.

Catalog construction requires exact setup/analysis cache linkage and a normalization
matching the approved edition/hash. Every span must resolve inside a selected block,
with exact quote bytes and any declared page metadata. Excluded or unlocated evidence
is refused, not filtered out. Claims, concepts and qualifications all remain in the
input findings with their category and approved references.

The question request's additional raw source window is the first exact catalog
span, not an arbitrary head-of-block excerpt. All other question evidence is carried
by the approved catalog passages/findings. Uncited raw ranges are not appended.
Transmission coverage remains explicit; this is not a claim of whole-book processing.

Multiple distinct references may support one lens. The same reference may support
multiple lenses or complications. Duplicates within one reference list are rejected.
Unknown, foreign or stale references cannot resolve, even if a caller copies the
current root binding. Application revision IDs still use the existing
study/setup/analysis/context/position namespace.

## Validation and repair

Stage validation and received-output persistence share the same catalog, wire parser
and hydrator. The app restores **all exact stored span fields**, including optional
`pageLabel`, then runs the unchanged domain validators. No fuzzy matches, whitespace
normalization, quote replacement, partial JSON salvage or acceptance of encoded/fenced
output is used. Invalid output remains an error; no retry or call limit is increased.

Repair feedback retains only finite question-reference/binding/choice rule identifiers
and the existing bounded schema codes/paths. Provider values, quote fragments and
native diagnostics are not reflected. The catalog prevents references to uncited
ranges; it does **not** prove arbitrary generated natural-language assertions are
entailed. Actual content review and approval gates remain required.

## Native schema mode

The producer DTO uses required-only strict objects and reference enums. Optional
source metadata belongs to app hydration, not the producer DTO, so it no longer
forces the question request into schema-guidance fallback. Tests check all object
properties are required, `additionalProperties` is false and quote/revision fields
are absent. The real synthetic stdio fixture checks the existing Codex `turn/start`
`outputSchema` slot and records `native-json-schema` mode; the inspected runtime
package is pinned to 0.162.1. No new native executable, account or provider call is
part of this offline implementation. This is static/fixture compatibility evidence,
not a claim of fresh live provider acceptance.

## Compatibility and rollout boundary

The prior `revision-boundary-only.diff` remains preserved in TEN-27 run evidence.
That patch moved app-owned revisions before validation while retaining the old
producer label field. This version supersedes that producer input: it removes the
field entirely and assigns revisions during explicit hydration. The original
`persistedQuestionIdentity` namespace and strict domain uniqueness remain unchanged.

Already-compatible saved banks and reader answers remain untouched. A missing-bank
legacy receipt refuses with a typed incompatibility rather than being reinterpreted
or causing a new provider call. A failed/nonretryable job is **not** requeued by this
contract. Existing setup/consent, unique shared-budget approval and all five spent
TEN-27 attempts remain authoritative. Deployment and any later recovery require
independent review and separately approved operational readiness; no migration,
new target, allowance reset or Send is authorized by adding this contract.
