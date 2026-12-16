import { useEffect, useRef } from "react"
import { z } from "zod"
import { useLanguage } from "../i18n/LanguageProvider.tsx"
import { LocalOcr } from "./LocalOcr.tsx"

export const Preview = z.object({
  accepted: z.literal(false),
  chapter: z.number().int().nonnegative(),
  occurrence: z.number().int().positive(),
  caption: z
    .object({
      blockId: z.string(),
      start: z.number().int().nonnegative(),
      end: z.number().int().positive(),
      text: z.string().max(512),
      continuation: z
        .array(
          z.object({
            blockId: z.string(),
            start: z.number(),
            end: z.number(),
            text: z.string().max(512),
          }),
        )
        .max(7),
    })
    .nullable(),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  excerpt: z.string(),
  width: z.number().int().positive().max(1024),
  height: z.number().int().positive().max(1024),
  png: z.string().max(1500000),
})

export function FigurePreview({
  image,
  asset,
  endpoint,
  expected,
}: {
  readonly image: z.infer<typeof Preview>
  readonly asset: { order: number; resource: string }
  readonly endpoint: URL
  readonly expected: string
}) {
  const { locale } = useLanguage()
  const ja = locale === "ja"
  const figure = useRef<HTMLElement>(null)
  useEffect(() => {
    figure.current?.focus()
  }, [])
  if (image.occurrence !== asset.order) return null
  const { caption } = image
  const [, , , revision, setup] = endpoint.pathname.split("/")
  const query = new URLSearchParams(endpoint.search)
  query.set("lang", locale)
  query.set("chapter", String(image.chapter))
  if (caption && setup) {
    query.set("setup", decodeURIComponent(setup))
    query.set("expected", expected)
    query.set("image", String(asset.order))
  }
  return (
    <figure ref={figure} tabIndex={-1}>
      <img
        src={`data:image/png;base64,${image.png}`}
        width={image.width}
        height={image.height}
        alt={ja ? `未確認の原図 ${asset.order}` : `Unverified source image ${asset.order}`}
      />
      <figcaption>
        <small>
          {ja
            ? `第${image.chapter + 1}章 · 画像 ${asset.order}`
            : `Chapter ${image.chapter + 1} · Image ${asset.order}`}{" "}
          · {image.width} × {image.height}
        </small>
        {caption ? (
          <>
            <blockquote>{caption.text}</blockquote>
            {caption.continuation.map((part) => (
              <blockquote key={part.blockId}>{part.text}</blockquote>
            ))}
            <p>
              {ja
                ? "この図の説明と、図中の単位や凡例を照らし合わせてください。説明だけでは図の内容を確認できません。"
                : "Compare this caption with the units and labels in the image. The caption alone does not verify what the image shows."}
            </p>
          </>
        ) : (
          <p>
            {ja
              ? "この画像だけに対応する図説明は特定できません。原本で確認し、不明な点を記録してください。"
              : "No single caption could be linked to this image. Check the original and note what remains unclear."}
          </p>
        )}
        <details>
          <summary>{ja ? "出典の詳細" : "Source details"}</summary>
          <small>
            {asset.resource} · SHA-256 {image.digest}
          </small>
          {caption &&
            [caption, ...caption.continuation].map((part) => (
              <p key={part.blockId}>
                {part.blockId}:{part.start}–{part.end}
              </p>
            ))}
        </details>
        {image.excerpt && (
          <details>
            <summary>{ja ? "章の冒頭（参考）" : "Chapter opening for context"}</summary>
            <p>{image.excerpt}</p>
          </details>
        )}
        <LocalOcr
          key={`${expected}:${asset.order}:${image.digest}`}
          path={`${endpoint.pathname}/recovery${endpoint.search}`}
          expected={expected}
          order={asset.order}
          digest={image.digest}
        />
        <a href={`/sources/${revision}?${query}`}>
          {caption
            ? ja
              ? "原文で図説明を確認"
              : "Read caption in context"
            : ja
              ? "原文の章を読む"
              : "Read the source chapter"}
        </a>
      </figcaption>
    </figure>
  )
}
