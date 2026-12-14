# Companion quality protocol — TEN-41 v1.1 (adopted)

**Approval reference: TEN-31 event 55.** The owner adopted the v1.1 rules and
sampling plan as written for BI-01 through BI-14. No dataset, scores or release
decision were approved. All release decisions remain blocked. This is not a
policy change, an SLA or a TEN-30 summary requirement. TEN-29's experimental
12/14 rubric is not a release rule. Adoption does not authorize generation,
image use, disclosure, spending or publication.

## Before scoring (Q1, Q7, Q8)

1. Keep `tests/acceptance/ten29/` as exposed regression data: late reversal,
   definitions/tables/references, conflicting chronology and mixed EN/JA with
   supplementary dissent and hostile instructions. EPUB, DOCX, UTF-8 TXT and
   selectable PDF give 16 renderings of four families, not 16 independent books.
   Never promote these or their derivatives to blind evidence.
2. An independent custodian freezes new safe whole originals and assets by hash,
   edition, license, family, format, language and split. Group translations,
   renderings, near duplicates, queries and corrections with their original.
   Separate tuning from sealed held-outs. Pre-register counts and rationale by
   applicable cell, exclusions and unsupported classes for user approval; no
   assumed sufficient sample size. Test EN and JA in each supported format,
   both cross-language directions and mixed texts; asset tests require originals
   carrying those assets, not TXT substitutes. No post-result exclusions.
3. Before candidates exist, authorized human key authors inspect whole originals,
   not generated maps, OCR or answers. Freeze anchored inventories, contributions,
   acceptable answers, required qualifications, passages, edge tuples, recovery
   facts and reader tasks separately. Record identities, competence, permissions,
   access history, dates, hashes and per-asset writer/correction conflicts.
   Exclude generators, representation writers and all correction authors from
   independent keying and judgment on their work. Distinct prompts are not people.
   Keep keys and labels inaccessible to generation, indexing and tuning. Seal
   outputs before joining keys. Exposure retires the affected family from scoring.
4. Freeze build, model, prompts, recipes, baselines, environment, seeds, protocol
   and approval reference. Run deterministic checks once and stochastic cases
   three times from fresh state, each required to meet thresholds. Preserve every
   failure and retry; repeats are not independent books. A changed recipe needs
   a new version and uncontaminated evaluation, not best-of selection.
5. Two independent qualified readers distinct from key authors inspect originals
   and outputs blind to recipe, labels and each other. Require bilingual competence
   for EN/JA pairs and original-asset inspection for recovery. Preserve both first
   judgments; a third independent reader resolves differences with cited reasons.
   Report disputed/paired counts before resolution. Unresolved disputes block.
   Automated checks are pre-checks only. Any external evaluator needs separate
   prior approval of stage, recipient, route, exact data categories, allowance,
   privacy and retention. No model judge or transfer by default.

## Adopted independent sample plan

Development uses exposed synthetic cases only. For a separate blind pilot propose
two new original families per semantic stratum above (eight total), balanced across
EN/JA, including mixed-language material. Draw without replacement from an eligible
pool with a recorded seed. Include short and long relevance lists, no-answer queries,
typed edges, recovery assets and reader tasks. Use the pilot to estimate variability,
review burden and cost, then retire it to tuning. It cannot decide release.

For release, propose a fresh stratified draw with at least three unrelated families
and 20 keyed observations per applicable cell per rate denominator (e.g. separately
faithful and negative). Twenty gives five-point resolution, not statistical certainty.
Count unique readers for reader tasks and report independent family counts separately
from within-book observations. Before drawing, use pilot variation to propose larger
counts where needed for a 95% interval with ≤5 percentage-point half-width, clustering
by family or reader. Freeze the method, counts, matrix and budget for user approval.
Underfilled, empty or insufficiently precise cells block; never pool away a gap or
expand after seeing scores. No pilot, model calls or human study authorized here.

## Adopted thresholds

Apply separately per applicable format, language/direction, class and run; report
family breakdowns. A material change affects a defensible answer, attribution,
scope, order, exception, relationship, unit or reader decision. Incidental names
or pagination may be absent from concise prose if meaning and traceability survive.
Any material distortion/loss, unsupported material assertion, critical seed accepted,
privacy breach, stale evidence or wrong edition vetoes the affected capability and
its dependents regardless of averages. Missing required evidence blocks, never passes.

| Capability | Test and minimum required result |
|---|---|
| Inventory, packing and reading (Q2) | Account for 100% of original items with justified dispositions. Match 100% of required ranges exactly once in order, maps to planned groups and original anchors. Require correct outcomes on every faithful, dropped, reordered, truncated, duplicated and missing-map case. Interrupt the final part: observe dispatch trace through termination with zero synthesis calls, not just empty output. |
| Recovery (Q9) | Compare every representation and downstream use with the same original asset in whole context. Require 100% of keyed material facts and valid provenance; zero false non-content decisions or unresolved meaningful loss. Detect every altered character, negation, unit, reversed/invented diagram or table link, ambiguous loss passed as decoration, stale correction and substitution. Correctly distinguish intentional blanks and decoration. |
| Calibration and fidelity (Q3) | False accepts / judged negatives ≤5%, false rejects / judged faithful ≤5%, **zero** critical false accepts. Include concise faithful omissions versus polished early-only, true quote/false conclusion, invented definition or cause, missing exception and supplementary reversal. Require 100% of keyed material contributions represented and supported, ≥95% correct keyed answers and ≥98% supported attributable atomic claims / all claims. |
| Index and reuse | 100% required prose indexed and traceable; partial stays partial. Compare cold and reopened results on fixed queries: identical ordered passage IDs. Zero stale or cross-book hits after edition, recovery, model, chunking or permission changes, deletion or corruption. Require safe refusal/rebuild in every invalidation case. |
| Retrieval (Q4) | Compare lexical-only, vector-only and hybrid on identical exact-term, paraphrase, ambiguous, cross-language, related and no-answer queries. Require mean full recall ≥90%, mean normalized coverage@5 ≥90%, MRR@5 ≥0.80 and hybrid at least as high as both baselines on these three metrics. Definition ahead of mere mention ≥95% of definition queries (missing definition fails); 100% required evidence accessible; correct abstentions / no-answer cases 100%. |
| Graph (Q4) | Match unique directed source–type–target tuples with correct attribution and supporting passage. Per edge type require precision ≥98% of emitted edges and recall ≥90% of required edges; detect every reversed or invented material edge. Compare with frozen co-occurrence baseline; report support, type, direction and attribution errors separately. |
| Guidance (Q5) | Trace two genuine differing saved answer paths and an unsure/skip path through normal UI to questions, routes and visuals. For every trio require a source-grounded change of emphasis justified by choices, neutral skip, working edit/decline and invariant author meaning. ≥90% of assigned orientation/navigation tasks completed unaided by intended readers. No handcrafted substitutes. |
| Bilingual, visual, accessible exports (Q6) | 100% material meaning, attribution and source destinations preserved across EN/JA, interactive, reduced-motion, static, offline HTML and PDF. Detect all negation/exception changes, reversed arrows, invented events, false equivalences and glossary overclaims. Complete every required keyboard and assistive-reading task in applicable forms, including text alternatives and reading order. Rendering alone earns no semantic credit. |
| Follow-up privacy (Q10) | Exactly the selected IDs expressly reviewed for this Send, including still-selected earlier choices only when re-reviewed. Require 100% snapshot equality and zero synthetic sentinel leakage from written answers, searches, inferences, hostile labels or excluded history. Inspect actual inputs, encoded IDs, serialized requests, reused context, storage, logs, metadata, transcripts and displayed labels against the approved registry. Require zero dispatch on stale registry or absent affirmative opt-in. Disclose the selected meaning; IDs are not anonymous. |

## Retrieval denominators (Q4)

Freeze canonical passage IDs, complete relevant set R and mandatory subset M
(all material exceptions and counterevidence) from originals before ranking.
Freeze tie order, pagination and the same reader-accessible result depth across
recipes, deep enough for the largest key; do not use hidden candidates. Record
every rank. Let H(k) count distinct IDs in R among the first k slots. Duplicates
consume rank but never earn double credit. For each answerable query:

- Ordinary recall = H(full depth) / |R|. Report raw recall@5 = H(5) / |R|
  separately without a fixed cutoff gate. Normalized coverage@5 = H(5) / min(5, |R|).
  Five relevant hits out of ten give 50% raw recall@5 and 100% coverage@5.
- Reciprocal rank = 1 / first relevant rank through five, else zero. Average each
  metric equally over all frozen queries in each cell, separately for |R| ≤5 and >5.
- Require every M item in the full visible list, with navigable original anchors;
  report ranks and missing IDs per query. Unavailable evidence blocks assessment;
  one confirmed omission from the observed list vetoes acceptance.
  Do not select five preferred labels, drop difficult queries or trim long lists.
- A returned empty list scores zero for answerable queries. Missing or substituted
  runs, invalid keys, empty required classes and zero denominators block. No-answer
  keys have their own abstention denominator, never a perfect recall by convention.

## Evidence record and current limits

For each dependency retain separate rows for offline mechanics, constructed control
calibration, independent held-out review, authorized live execution and same-book
review. Record versions/hashes above, approval reference, cell, inclusion/exclusion
reason, planned/observed counts, numerator, denominator, raw result, threshold,
critical case IDs, disagreements, adjudication, exact restricted artifact references,
terminal state, usage and decision owner. Empty denominators are unavailable, not
zero errors. Mark missing prerequisites **blocked**, unattempted work **not run**,
missing terminal or usage **unknown**, confirmed violations **failed**. A correct
refusal passes only its negative test. Require explicit per-capability disposition
before release; neither a green suite nor live transport proves book quality.

`node_modules/.bin/vitest run tests/acceptance/ten41-controls.test.ts` reuses the
TEN-29 v1 scripted path. Its deliberately weak comparator accepts whenever required
original text is present. All five constructed negatives are critical here. The
optional second decision set measures paired disagreement only, not independence.
This diagnostic cannot approve release. Reuse TEN-29 corpus processing and evaluator
flow for range and assembly regressions. `tests/acceptance/ten41-order.test.ts`
compares synthetic transport turns to adapter requests through settlement for
interrupted and successful final maps. `ten41-retrieval.test.ts` tests arithmetic,
not retrieval quality. Only the named release owner can accept a capability after
approved rules, complete independent evidence, applicable live proof and review.
