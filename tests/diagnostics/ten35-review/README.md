# TEN-35 · Creator only — one offline development observation

Use two people with separate, trusted, non-synced workspaces. Use the existing
Node 24 environment and installed dependencies. No app, model, network, personal
information or credentials. This is neither the pinned example nor Event 59.
Never reuse a prior image. Do not give the reader this guide, the repository,
tests, creator code, hashes of the key, or access to the creator workspace.

**Before creating the image:** separately provision only `READER.md`, `reader.ts`,
`files.ts` and `seal.ts` for the reader. The reader needs Node 24 alone, no
packages or repository. Only the creator uses the repository's installed Zod.
Have the reader run `node "$TOOLS/reader.ts" --preflight` from the empty
temporary workspace as described in `READER.md`. Wait for confirmation of
`Reader ready. No attempt used.` before preparing the image. The preflight
does not read the image or response, create a marker, or test write access.
If readiness, separation or offline operation is unavailable, stop. Agree on one
attempt and an independent offline record for the two receipts (paper is fine).
Keep the same shells open. Any interruption, invalidity, mismatch or uncertainty
ends the exercise. Never delete a marker to retry or generate a replacement.

1. **Creator**, from repository root, run once:

   ```sh
   KIT="$PWD/tests/diagnostics/ten35-review"
   C=$(mktemp -d "${TMPDIR:-/tmp}/ten35-creator-XXXXXX")
   (cd "$C" && node "$KIT/creator.ts" prepare)
   ```

   Record the printed SHA-256 commitment **before** handoff. It covers a fresh
   non-secret random nonce, exact PNG digest and sorted key in `creator/frozen.json`.
   The creator-only files are written exclusively before the share file. The
   geometry checker reads the PNG without the key, checks every box, label,
   shaft, tip and unused pixel, then compares the reconstructed graph to the key.
   It accepts only this restricted layout family, not arbitrary diagrams.
2. **Transfer only** `$C/share/diagram.png` unchanged by offline copy. Receive
   `response.json` once, plus its separately recorded SHA-256. Place the packet
   unchanged at `$C/response.json`. Do not inspect or edit it. Use the original
   recorded receipts, not fresh hashes computed after the exchange:

   ```sh
   (cd "$C" && node "$KIT/creator.ts" verify CREATOR_DIGEST READER_DIGEST)
   ```

3. Record only the outcome: `agreement-only`, `mismatch`, `uncertain` or
   `invalid`. Errors also mean stop. Verification consumes the attempt before
   reading the evidence. Case and direction matter; list order does not. No
   corrections, further comparison, disclosure of answers or release verdict.
   Delete both temporary workspaces and transfer copies after recording the
   outcome, within 24 hours. Do not retain raw images, keys or responses in logs.

File permissions, hashes and exclusive markers detect accidental changes and
replays in the same workspace. They cannot prove identity, independence, time,
honest custody or prevent copying/resetting a directory by its owner. This is not
a hidden quality dataset, a provider capability test, or release authorization.

**Maintainer regression only** (dummy data, temporary directories, no participants):

```sh
env -u TEN28_EPUB -u TEN29_EVIDENCE_ROOT node_modules/.bin/vitest run tests/diagnostics/ten35-review.test.ts
```
