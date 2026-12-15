import { execFile } from "node:child_process"
import { inflateSync } from "node:zlib"
import { z } from "zod"

const target = z.strictObject({ order: z.number().int().positive(), expected: z.string() })
export const previewAction = z.union([
  target.extend({ action: z.enum(["preview", "caption"]) }),
  target.extend({
    action: z.literal("ocr"),
    language: z.enum(["eng", "jpn"]),
    digest: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
])
export const attemptsOcr = z.object({ action: z.literal("ocr") })

const dependencies = [
  "tesseract/libtesseract",
  "leptonica/libleptonica",
  "libarchive/libarchive",
  "libpng/libpng16",
  "jpeg-turbo/libjpeg",
  "giflib/libgif",
  "libtiff/libtiff",
  "webp/libwebp",
  "webp/libwebpmux",
  "webp/libsharpyuv",
  "openjpeg/libopenjp2",
  "zstd/libzstd",
  "xz/liblzma",
  "lz4/liblz4",
  "libb2/libb2",
]
const libraries = dependencies.map((pair) => {
  const [formula, name] = pair.split("/")
  return `(regex #"^/opt/homebrew/(Cellar/${formula}/[0-9._]+|opt/${formula})/lib/${name}([.][0-9]+)*[.]dylib$")`
})
const executable = `(regex #"^/opt/homebrew/Cellar/tesseract/[0-9._]+/bin/tesseract$")`
export const policy = `(version 1)(deny default)(import "system.sb")
(allow process-exec ${executable})
(allow sysctl-read)
(allow file-read-metadata ${dependencies.map((pair) => `(literal "/opt/homebrew/opt/${pair.split("/")[0]}")`).join("\n")}
 (literal "/opt/homebrew/share/tessdata"))
(allow file-read* file-map-executable ${executable} (literal "/opt/homebrew/bin/tesseract") ${libraries.join("\n")})
(allow file-read* (regex #"^/opt/homebrew/(Cellar/tesseract/[0-9._]+/)?share/tessdata/(eng|jpn)[.]traineddata$"))
(deny network*)(deny file-write*)`

// Tesseract also accepts lists of filenames. Only a newly constructed binary graymap reaches stdin.
function graymap(png: string) {
  if (png.length > 1500000) return null
  const data = Buffer.from(png, "base64")
  if (
    data.length < 57 ||
    data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
    data.readUInt32BE(33) + 57 !== data.length
  )
    return null
  const width = data.readUInt32BE(16),
    height = data.readUInt32BE(20)
  const channels = [1, 0, 3, 0, 2, 0, 4][data.readUInt8(25)]
  if (!channels || !width || !height || width > 1024 || height > 1024 || width * height > 262144)
    return null
  const stride = 1 + width * channels
  const raw = inflateSync(data.subarray(41, -16), { maxOutputLength: stride * height })
  if (raw.length !== stride * height) return null
  const pixels = Buffer.alloc(width * height)
  for (let y = 0; y < height; y++) {
    if (raw[y * stride] !== 0) return null
    for (let x = 0; x < width; x++) {
      const i = y * stride + 1 + x * channels
      const alpha = channels % 2 === 0 ? raw.readUInt8(i + channels - 1) : 255
      const gray =
        channels < 3
          ? raw.readUInt8(i)
          : (299 * raw.readUInt8(i) + 587 * raw.readUInt8(i + 1) + 114 * raw.readUInt8(i + 2)) /
            1000
      pixels[y * width + x] = Math.round(255 - ((255 - gray) * alpha) / 255)
    }
  }
  return Buffer.concat([Buffer.from(`P5\n${width} ${height}\n255\n`), pixels])
}

let busy = false
export async function recognizePreview(png: string, language: "eng" | "jpn", timeout = 3500) {
  const unavailable = { status: "unavailable", accepted: false }
  if (process.platform !== "darwin") return unavailable
  if (busy) return { status: "busy", accepted: false }
  busy = true
  try {
    const pixels = graymap(png)
    if (!pixels) return unavailable
    const args = [
      "-p",
      policy,
      "/opt/homebrew/bin/tesseract",
      "stdin",
      "stdout",
      "--tessdata-dir",
      "/opt/homebrew/share/tessdata",
      "-l",
      language,
      "--psm",
      "6",
      "--dpi",
      "150",
    ]
    const result = await new Promise<string | null>((resolve) => {
      const child = execFile(
        "/usr/bin/sandbox-exec",
        args,
        {
          cwd: "/",
          env: { OMP_THREAD_LIMIT: "1", LC_ALL: "C" },
          timeout: Math.min(3500, Math.max(1, timeout)),
          killSignal: "SIGKILL",
          maxBuffer: 8192,
        },
        (error, stdout) => resolve(error ? null : stdout.trim()),
      )
      child.stdin?.on("error", () => child.kill("SIGKILL"))
      child.stdin?.end(pixels)
    })
    if (result === null || result.length > 2048) return unavailable
    return result
      ? { status: "uncertain", text: result, accepted: false }
      : { status: "empty", accepted: false }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return unavailable
  } finally {
    busy = false
  }
}
