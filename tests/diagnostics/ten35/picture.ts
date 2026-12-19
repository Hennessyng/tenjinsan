import { mkdtemp, open, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { normalizeEpub, previewEpubImage } from "@reading-studio/ingestion/normalize"
import { epubEntries, zipFixture } from "@reading-studio/ingestion/test-support"
import { diagram, digest, shapes } from "./diagram.ts"

export const imagePin = "9bfbd9920ae955da3e3d0a4cb4bb7b307d5ac2eb469c8962ef29c5926235b9b6"

export const shapePin = "b3358f8e8101b111e4e60d0e2c650aa1b31878f5e5b5ac5aa0066722b25a2f9c"
export type Trial = "graph" | "sentence"

export async function exportSentenceImage() {
  const image = await extractDiagram("sentence")
  if (!image) return { outcome: "blocked" } as const
  const path = join(await mkdtemp(join(tmpdir(), "ten35-view-")), "image.png")
  await writeFile(path, Buffer.from(image.png, "base64"), { flag: "wx", mode: 0o600 })
  return { outcome: "extracted", path, imageDigest: image.imageDigest } as const
}

export async function extractDiagram(trial: Trial = "graph") {
  const png = trial === "graph" ? diagram(8) : shapes()
  if (digest(png) !== (trial === "graph" ? imagePin : shapePin)) return null
  const bytes = zipFixture([
    ...epubEntries.map(({ name, text }) => ({
      name,
      text: text
        .replace("</body>", name === "book/chapter.xhtml" ? '<img src="i.png"/></body>' : "</body>")
        .replace("</manifest>", '<item id="i" href="i.png" media-type="image/png"/></manifest>'),
    })),
    { name: "book/i.png", text: "", bytes: png },
  ])
  const directory = await mkdtemp(join(tmpdir(), "ten35-"))
  try {
    const path = join(directory, "fixture.epub")
    await writeFile(path, bytes, { mode: 0o600, flag: "wx" })
    const file = await open(path, "r")
    try {
      const { assets } = await normalizeEpub(file)
      const [asset] = assets
      if (assets.length !== 1 || asset?.state !== "unreviewed" || asset.digest !== digest(png))
        return null
      const image = await previewEpubImage(path, digest(bytes), asset)
      if (!image || image === "busy" || image.png !== png.toString("base64")) return null
      return { imageDigest: asset.digest, png: image.png } as const
    } finally {
      await file.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
