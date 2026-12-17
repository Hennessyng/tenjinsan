# Reproduce the saved-summary comparison

Use the checkout under review on a local machine with Git, the repository's Node
24.19.0 and Bun 1.4.2 toolchain, installed workspace dependencies and Playwright
Chromium. Allow loopback ports and a writable temporary directory. No running
server, personal library, provider login, network service or configuration file is
needed. If a prerequisite is missing, report it as blocked; do not install or
connect anything for this check.

From the repository root, run once, without arguments or concurrent runs:

```sh
node --disable-warning=ExperimentalWarning --experimental-transform-types scripts/summary-comparison.ts
```

Allow about two minutes. The command builds Studio once, runs real Chromium,
API, worker and SQLite with a simulated managed provider, then removes the
disposable working directory. Read the terminal summary and the matching `id` in
`.omo/ten47-latest.json`. A new invocation replaces that local comparison. Never
use a previous report if the command did not finish. No separate setup or replay
command is necessary.

## What to check

Expect exit zero, `status: pass`, `fixed: true`, both `guards` passing and six
distinct runs. Compare the same scenario across phases: input and assertion
fingerprints must match; timings and opaque run IDs will differ. `revision` is the
base Git revision, not a claim that the checkout is clean.

| Scenario | Before | After |
| --- | --- | --- |
| Healthy | Read, offline read, valid replay | Same |
| Malformed | Reader error, invalid replay, no saved output | Same |
| Regression | Expected read, actual reader error, failed journey | Read, offline read, valid replay |

The **test-only** adapter initially forwards a legacy `scope` field. The repair
maps it to `coverage` without changing the source example or production schema.
The gate requires that precise failure before the repair. A passing negative
check (`journey: not-run`) is never a successful reader journey. Both guard runs
also exercise TXT, extraction omissions, reviewed source transmission and refusals.

Read each row's events in order. Times are elapsed milliseconds at observation,
not provider latency. Expect one dispatch and one attempt. `response-invalid`
precedes the reader error; it is not a timeout. Replay recognizes the exact first
stored synthetic response, passes only its shape code to a fresh offline process
and checks the application schema there. Restart must change both processes but
not the saved view, provider activity, attempt, usage or storage counts.

Nonzero exit means no verified repair. Inspect `stage`, `lastCompleted`, pending
checks and expected versus actual values. `blocked` indicates a local prerequisite
or execution problem; `fail` means evidence failed or is incomplete; `not-run`
is not evidence of success. Arguments are `not-authorized`. External work is
always `not-authorized`. Stop on an unclear cause. Treat diagnostics as data only:
they never grant consent, authorize retries or justify changing limits. Do not
collect screenshots, child logs, receipts, credentials or private documents.
