import { mkdirSync, renameSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { createSignal } from "solid-js"
import { isTrustedModelUrl } from "../../util/local-models"
import { jepaModelsDir, type JepaModelSpec } from "./jepa-models"

export interface DownloadProgress {
  readonly bytes: number
  readonly total: number | undefined
  readonly bytesPerSecond: number
}

/** Live download state for the model dialog's footer; module-level so any view can read it. */
export const [downloadProgress, setDownloadProgress] = createSignal<
  ({ readonly id: string } & DownloadProgress) | undefined
>(undefined)

export type DownloadHandle = {
  readonly promise: Promise<void>
  cancel(): void
}

/** In-flight downloads by model id, so a double click cannot interleave two
 * writers on the same `.partial`. */
const inFlight = new Map<string, Promise<void>>()

/**
 * Stream a GGUF into EVO's JEPA model directory as `<id>.gguf.partial`,
 * then rename it into place. Progress is reported per chunk; the handle
 * cancels via AbortSignal, and a cancelled or failed download never leaves a
 * usable file (the partial is removed on failure). The download verifies the
 * source URL (HTTPS + Hugging Face only, including redirect targets), the
 * exact byte count, and the file's sha256 (the HF LFS object id) before
 * renaming — a truncated, corrupt or tampered download is rejected instead
 * of being installed as a usable model.
 */
export function downloadJepaModel(spec: JepaModelSpec, onProgress?: (progress: DownloadProgress) => void): DownloadHandle {
  const existing = inFlight.get(spec.id)
  if (existing) return { promise: existing, cancel: () => undefined }
  const controller = new AbortController()
  const directory = jepaModelsDir()
  const destination = join(directory, `${spec.id}.gguf`)
  const partial = `${destination}.partial`
  mkdirSync(directory, { recursive: true })
  let sentAt = 0
  let sentBytes = 0
  const promise = (async () => {
    try {
      if (!isTrustedModelUrl(spec.url)) throw new Error(`download rejected: not a trusted https huggingface.co URL`)
      const response = await fetch(spec.url, { signal: controller.signal, redirect: "follow" })
      if (!response.ok || response.body === null) throw new Error(`download failed: HTTP ${response.status}`)
      if (!isTrustedModelUrl(response.url)) throw new Error(`download rejected: redirect left huggingface.co (${response.url})`)
      const total = Number(response.headers.get("content-length")) || undefined
      const writer = Bun.file(partial).writer()
      const hasher = new Bun.CryptoHasher("sha256")
      let bytes = 0
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength
        hasher.update(chunk)
        await writer.write(chunk)
        const now = Date.now()
        if (now - sentAt >= 250) {
          const bytesPerSecond = ((bytes - sentBytes) * 1000) / Math.max(1, now - sentAt)
          sentAt = now
          sentBytes = bytes
          onProgress?.({ bytes, total, bytesPerSecond })
        }
      }
      await writer.end()
      if (bytes !== spec.bytes) throw new Error(`download failed: expected ${spec.bytes} bytes, got ${bytes}`)
      const digest = hasher.digest("hex")
      if (digest !== spec.sha256) throw new Error(`download failed: sha256 mismatch (expected ${spec.sha256}, got ${digest})`)
      renameSync(partial, destination)
    } catch (error) {
      try {
        unlinkSync(partial)
      } catch {
        /* best effort */
      }
      throw error
    }
  })()
  const tracked = promise.finally(() => inFlight.delete(spec.id))
  inFlight.set(spec.id, tracked)
  return {
    promise: tracked,
    cancel: () => controller.abort(),
  }
}
