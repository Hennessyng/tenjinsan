import { createHash } from "node:crypto"
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

export function workspace() {
  const root = realpathSync(process.cwd())
  const location = relative(realpathSync(tmpdir()), root)
  if (!/^ten35-(?:creator|reader|dummy)-[a-zA-Z0-9]+$/u.test(location))
    throw new TypeError("Expected isolated temporary directory")
  return root
}

export function hash(data: Buffer) {
  return createHash("sha256").update(data).digest("hex")
}

export function load(root: string, name: string) {
  const path = join(root, name)
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 8192) throw new TypeError("Invalid review file")
  return readFileSync(path)
}

export function freeze(root: string, name: string, data: Buffer | string) {
  writeFileSync(join(root, name), data, { flag: "wx", mode: 0o400 })
}
