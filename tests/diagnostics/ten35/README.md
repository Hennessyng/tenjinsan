# TEN-35 · Offline rehearsal only

From the repository root with its existing dependencies:

```sh
env -u TEN28_EPUB -u TEN29_EVIDENCE_ROOT node_modules/.bin/vitest run tests/diagnostics/ten35-bounded.test.ts --silent=false
```

No input is needed. Do not supply a file, endpoint or credentials. This is a
test of [the proposed controls](../../../docs/TEN-35-bounded-test-proposal.md),
not an image reader, real approval, independent score or capability certificate.

`diagram.ts` draws a pinned 256 × 160 one-bit PNG in memory. The two request
frames contain only the stage, PNG, instruction, output schema and, for the
check alone, the parsed candidate. `script.ts` produces fixed synthetic replies;
it never reads the image or imports `example-key.ts`. The separate example key
is visible to developers, not a secret held-out key. The scorer compares both
readings to it after both terminals. Agreement on a wrong graph still fails.

`match` reports `pass`, `live: false`, `certified: false`, two simulated starts
and 8,062 / 8,257 local JSON bytes including newlines (delta 195). Digests pin
serialization. Treat drift as a review failure, not a reason to update the pins
automatically. A passing test suite includes expected `wrong` and `unknown`
outcomes. Usage is a synthetic counter and time is scripted milliseconds.
These cannot establish provider pricing, elapsed time, retries or token limits.

Each test case is an isolated experiment. Two simulated slots must be available;
each stage has a separate simulated decision and byte comparison. Limits are
32,000 request and reply-frame bytes, 2,048 answer bytes, and stops at 60,000 ms
per stage or 120,000 ms total. There is no transport, live mode or retry.

The owner-only temporary SQLite ledger records the start before the scripted
reply and contains only counters, stage, request digest, sizes and status. A
restart case closes and reopens that file and permanently closes the run. No
resume entry point exists. `finally` deletes the test directory; a real process
kill could leave an orphaned `ten35-offline-*` temporary directory. Remove only
that run's directory within 24 hours. This is not a production crash-recovery
or retention service. Re-running the suite starts new isolated test cases.
