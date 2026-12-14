import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const repository = fileURLToPath(new URL("../../", import.meta.url))

function outside(root: string, path: string) {
  const distance = relative(root, path)
  return distance.startsWith(`..${sep}`)
}

export async function openLocalInput(
  selection: string,
  kind: "book" | "evidence",
  root = repository,
) {
  const invalid = new TypeError("Invalid local audit input")
  const basename = kind === "book" && /^[^/\\\0]+\.epub$/u.test(selection)
  if (kind === "book" && !selection.endsWith(".epub")) throw invalid
  if (!basename && (!isAbsolute(selection) || !outside(root, selection))) throw invalid
  const path = basename ? join(root, selection) : selection
  const before = await lstat(path)
  if (!before.isFile() || before.nlink !== 1) throw invalid
  const resolved = await realpath(path)
  if (!basename && !outside(await realpath(root), resolved)) throw invalid
  const file = await open(
    resolved,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const actual = await file.stat()
    if (!actual.isFile() || actual.dev !== before.dev || actual.ino !== before.ino) throw invalid
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}
