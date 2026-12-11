# Ordinary summaries — app-summary-1

This is a separate, application-bounded ChatGPT summary policy. It does not supply
a capacity certificate, relax strict whole-book analysis, enable experimental
native release, or reuse historical approvals. A real provider trial still needs
separate approval. Offline fixtures do not establish live readiness or quality.
Changing the limits, request builder, output contract or consent meaning requires
a new policy version and fresh review, not reinterpretation of saved grants.

## Limits and what they mean

| Quantity | Limit | Enforcement |
| --- | --- | --- |
| Complete inference request frames | 32,000 UTF-8 bytes | Existing Codex dispatcher measures serialized `thread/start` plus `turn/start` frames; book text is not sent if the sum exceeds the limit. |
| Collected response notifications | 64,000 UTF-8 bytes | Sum of serialized `{method, params}` notification payloads observed during the attempt; excess stops local collection and leaves an unknown outcome. |
| Saved response receipt | 64,000 UTF-8 bytes | Includes response, application frame observations and source coverage; excess cannot become a saved successful summary. |
| Active inference waiting | 60 seconds | Deadline starts before managed-session acquisition; abort stops an acquired transport. A late-acquired session checks abort before sending. |
| Application attempts | One per approved summary | Existing durable run/attempt ledger; no automatic transport retry or schema repair. Repeating Send only returns saved status. |

The review's `requestBytes` measures **tool-input JSON**, including instructions,
schema and every extracted block, not a guessed provider token count. Complete
runtime frames also include transport metadata and are measured separately, so a
reviewed request may still refuse before transmitting book text. No source is
silently dropped, split, or truncated. Too-large or empty input needs a different
source; uncertain transmitted work needs a human decision, never an automatic retry.

These limits do **not** control provider-side tokens, internal requests, credits,
cost, or provider-side generation after local cancellation. Provider context
capacity is not certified; a provider can reject a request the app admits.
The retained legacy settings value `maxOutputTokens` is not forwarded as a Codex
output-token cap and must not be presented as one. Bounds are not a memory ceiling
for the underlying JSON-RPC parser. Metadata/login operations are not inference
attempts or covered by the inference-frame byte quantity.

## Review, send and saved read

1. Open **Book summaries** beside a source in the library or source reader.
   `/sources/:normalizationId/summary` lists saved requests and completed summaries
   using `GET /api/summaries/:normalizationId`; it does not read connection state
   or create a new review.
2. Choose **New summary review**, use the existing explicit ChatGPT connection
   controls if needed, select a model and study identity, and submit **Review
   summary request**. This `POST` creates a review only; it never sends book text.
3. `/sources/:normalizationId/summary/:setupId` shows exact content, omissions,
   account/destination/model and application limits. Explicit Send requires its
   exact `reviewBinding`, limits acknowledgement, and omission acknowledgement
   for partial extraction. Changed authority requires fresh review.
4. The normal worker recognizes only the separate `app-summary-1` job version,
   rechecks source/grant/destination/model, and uses the existing managed Codex
   transport, SQLite claims, fencing, cancellation, receipts and unknown recovery.
5. Only completed, schema-valid output is readable as success. The immutable
   receipt and completed-job hash retain summary, key ideas, qualifications,
   model-reported coverage, exact source identity and extraction omissions.
   Saved pages use GET only, without reconnecting or generating. Refresh is manual.
6. Stop/Cancel uses the existing owner-job endpoint after an initially unchecked
   acknowledgement. Unknown outcomes have an explicit Stop action, not automatic
   retry. Cancellation does not imply recall, remote termination or zero usage.

EN/JA chrome follows the app catalog; generated text is not silently translated.
The existing library design, source reading and strict setup remain available.
No interview, lesson, export, or semantic-verification campaign is a prerequisite.
Structural validation is not a guarantee of source fidelity. Normal-app EPUB/TXT
import, a real process-restart journey, complete visual QA, wider checks and
independent review remain required; the focused synthetic UI checks are not live
provider or MVP acceptance. Assisted live review still needs separate exact approval.
