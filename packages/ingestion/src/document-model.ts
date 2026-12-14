import type { RecoveryAsset, SourceBlock } from "@reading-studio/contracts"
import type { z } from "zod"
import type { epubAssets } from "./epub-assets.ts"

export type DocumentBlock = Omit<z.infer<typeof SourceBlock>, "id"> & { readonly fragment?: string }
export type ExtractedDocument = {
  readonly imageCounts?: ReturnType<ReturnType<typeof epubAssets>["accounting"]>
  readonly assets?: readonly RecoveryAsset[]
  readonly originals: readonly {
    readonly path: string
    readonly role: "main-chapter" | "supplementary"
    readonly text: string
  }[]
  readonly chapters: readonly {
    readonly path: string
    readonly role: "main-chapter" | "supplementary"
    readonly blocks: readonly DocumentBlock[]
  }[]
  readonly skipped: readonly {
    readonly path: string
    readonly role?: "main-chapter" | "supplementary"
    readonly reason: string
  }[]
  readonly coverage: "complete" | "partial"
  readonly pages: readonly {
    readonly path: string
    readonly fragment?: string
    readonly label: string
  }[]
}
