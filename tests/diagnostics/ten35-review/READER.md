# Reader · one independent offline reading

Use Node 24 and only `READER.md`, `reader.ts`, `files.ts` and `seal.ts`. No
packages, installs or repository are needed. Do not consult a key, another
reader or a model. **Before receiving the image**, run from the tools directory:

```sh
TOOLS="$PWD"
R=$(mktemp -d "${TMPDIR:-/tmp}/ten35-reader-XXXXXX")
(cd "$R" && node "$TOOLS/reader.ts" --preflight)
```

Expect `Reader ready. No attempt used.` Tell the creator only that you're ready.
Otherwise stop before handoff. This checks the runtime, workspace and parser
without reading any submission or creating files. Keep this shell open. The
command **without** `--preflight` below consumes the attempt, even on error.

Place the one received PNG at `$R/diagram.png`. View that exact file locally.
Do not convert it. Write your own first reading to `$R/reading.json` in a local
plain-text editor. Use the following field order, no extra fields or identifiers:

```json
{"labels":[],"arrows":[],"isolated":[],"uncertain":true}
```

Replace the empty arrays with your observations. Use exact quoted uppercase
letters. List each label, arrow and isolated entry once. No duplicate fields,
escapes or extra text. Each arrow is a two-string array: tail first,
then the label at the pointed tip. List only drawn arrows. Isolated labels touch
no arrow. Keep `uncertain` true if anything is unclear; do not guess. Otherwise
set it to false. Save once, then run once:

```sh
(cd "$R" && node "$TOOLS/reader.ts")
```

Record the printed digest separately. Return just `$R/response.json` unchanged
and that digest offline. The packet contains your reading and the PNG digest,
not an encrypted message. No edits, second submission or retry, even after an
error. Delete local and transfer copies after handoff, within 24 hours.
