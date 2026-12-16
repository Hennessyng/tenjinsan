# Stored managed status — synthetic diagnostic only

**Do not use a real database.** This is not an application endpoint, connection refresh, model discovery, meter or permission to send. Run only the synthetic test from the repository root:

```sh
node_modules/.bin/vitest run tests/diagnostics/ten31-status.test.ts --reporter=verbose
```

The test creates private, disposable fixtures from the installation, maintenance and subscription migrations. It invokes `scripts/ten31-status.ts` with the single flag `--stored-managed-status` and one absolute synthetic path on stdin, without a newline. Do not redirect a database into stdin. The CLI does not discover paths, load application configuration, import application storage or start services. The test closes and removes its fixtures.

## Output

`freshness` is `stale` for a stored observation and `unknown` on refusal. `status` is a stored category or `unknown`. `models` is `listed` or `empty` only for a stored connected, checked catalog; otherwise `unknown`. Neither flag establishes current access. `live` and `meter` are always false. Refusal also returns a fixed JSON object; process success alone does not mean a record was found.

## Boundary and limitations

- macOS only, with the pinned Xcode Python runtime path, sandbox-exec and SQLite JSON support. The launcher accepts only the synthetic temporary directory pattern. The child receives an empty environment, no network or filesystem writes, and a four-second timeout. No fallback. A target path is a sandbox parameter visible to local process inspection, so never supply a private path.
- Only trusted test-created files are in scope. Ownership, permissions, canonical paths, link count, header, sidecars, schema shape, maintenance state, revision binding and conflicting locks are checked. These checks do not authenticate a database or rule out an idle open handle, an adversarial file replacement or a race between checks. Do not use untrusted files or copy, checkpoint, convert or rename a live database to satisfy these checks.
- SQLite opens with `mode=ro`, normal locking, `query_only`, memory temp storage and untrusted schema mode. The fixed query uses an authorizer and returns only categories. Installation keys and revision are compared inside SQLite. No library rows, account fields, credentials, model identifiers or labels are returned. SQLite must still process the mixed session JSON and may read pages containing unrelated data. This is not physical field isolation.
- The application enables WAL (`packages/storage/src/database.ts:32`). This reader rejects WAL even without sidecars, and rejects views and triggers. The normal application database is not an eligible target. No inference, live status, quota or TEN-35 preflight can be inferred.

Before any real check, obtain independent review and explicit approval for a trusted, quiescent **metadata-only** source that does not expose mixed records. Prefer a dedicated minimal projection. This fixture-only interface is not an instruction to create that projection or inspect private storage.
