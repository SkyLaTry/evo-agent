import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statfsSync, statSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { homedir, freemem } from "node:os"
import { spawnSync } from "node:child_process"

/**
 * Local-model first-launch support: the curated starter models (original
 * creators on Hugging Face, exact object sizes verified 2027-01-01), live
 * host capability probes for the runnability badges, local-model detection
 * across the Yodia Smart Router store and peer model directories, and the
 * streaming downloader (JEPA-download pattern, extended to multi-part GGUFs).
 *
 * Downloaded files land directly in the YSR models directory; YSR's
 * catalogAsDiscovered() scan registers them on the next models request, so
 * no import command is needed.
 */

export interface LocalModelPart {
  readonly url: string
  /** Exact file size in bytes (HF object size). */
  readonly bytes: number
}

export interface LocalModelSpec {
  /** Catalog/file stem of the first part (YSR registers by file stem). */
  readonly id: string
  /** Display family name. */
  readonly name: string
  /** i18n key for the one-line description. */
  readonly noteKey: string
  readonly parts: readonly LocalModelPart[]
  readonly totalBytes: number
}

const HF = "https://huggingface.co"

/**
 * The starter ladder, smallest first — all from the original creators or the
 * standard quantization houses for them (the originals publish no GGUF):
 * Bonsai PTQ1_0 runs on the stock YSR engine (its ggml fork carries the
 * ternary types), Glimmer and Qwen4 are plain Q4_K_M quants.
 */
export const LOCAL_AI_MODELS: readonly LocalModelSpec[] = [
  {
    id: "Ternary-Bonsai-2-27B-PTQ1_0",
    name: "Bonsai 27B",
    noteKey: "firstLaunch.model.bonsai.note",
    parts: [
      {
        url: `${HF}/prism-ml/Ternary-Bonsai-2-27B-gguf/resolve/main/Ternary-Bonsai-2-27B-PTQ1_0.gguf`,
        bytes: 5_946_648_928,
      },
    ],
    totalBytes: 5_946_648_928,
  },
  {
    id: "Muse-Glimmer-1.5-30B-Uncensored-Q4_K_M",
    name: "Muse Glimmer 30B",
    noteKey: "firstLaunch.model.glimmer.note",
    parts: [
      {
        url: `${HF}/AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF/resolve/main/Muse-Glimmer-1.5-30B-Uncensored-Q4_K_M.gguf`,
        bytes: 16_935_316_192,
      },
    ],
    totalBytes: 16_935_316_192,
  },
  {
    id: "Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002",
    name: "Qwen4 35B-A3B",
    noteKey: "firstLaunch.model.qwen4.note",
    parts: [
      {
        url: `${HF}/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf`,
        bytes: 23_664_328_800,
      },
      {
        url: `${HF}/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf`,
        bytes: 11_520_258_240,
      },
    ],
    totalBytes: 35_184_587_040,
  },
]

/** Runnability badge levels, best first. */
export type RunLevel = "will" | "likely" | "slow" | "no"

export interface HostHardware {
  /** Free VRAM in bytes (NVIDIA via nvidia-smi), undefined when absent. */
  readonly vramFreeBytes: number | undefined
  /** Available RAM in bytes, undefined when unreadable. */
  readonly ramAvailableBytes: number | undefined
  /** Free disk bytes on the volume that will hold the model. */
  readonly diskFreeBytes: number | undefined
}

function readVramFreeBytes(): number | undefined {
  try {
    // nvidia-smi ships with the NVIDIA driver on Windows and Linux alike.
    const proc = spawnSync("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"], {
      encoding: "utf8",
      timeout: 5000,
    })
    if (proc.status !== 0) return undefined
    const mib = Number.parseInt((proc.stdout ?? "").trim().split("\n")[0] ?? "", 10)
    return Number.isFinite(mib) ? mib * 1024 * 1024 : undefined
  } catch {
    return undefined
  }
}

function readRamAvailableBytes(): number | undefined {
  if (process.platform === "linux") {
    try {
      const raw = readFileSync("/proc/meminfo", "utf8")
      const match = /^MemAvailable:\s+(\d+) kB$/m.exec(raw)
      if (match) return Number.parseInt(match[1]!, 10) * 1024
    } catch {
      /* fall through to the portable estimate */
    }
  }
  try {
    return freemem()
  } catch {
    return undefined
  }
}

function readDiskFreeBytes(directory: string): number | undefined {
  try {
    const stats = statfsSync(directory)
    return Number(stats.bavail) * Number(stats.bsize)
  } catch {
    return undefined
  }
}

/** Live host capability: free VRAM, available RAM, free disk. Never cached. */
export function readHardware(modelsDir: string): HostHardware {
  return {
    vramFreeBytes: readVramFreeBytes(),
    ramAvailableBytes: readRamAvailableBytes(),
    diskFreeBytes: readDiskFreeBytes(modelsDir),
  }
}

/**
 * The four first-launch badges, computed from live memory (llama.cpp mmaps
 * weights, so RAM offload paging is real): weights + ~1.5 GiB KV/scratch fit
 * free VRAM → will run; + ~1 GiB fits available RAM → will likely run (CPU);
 * weights alone fit RAM → will slowly run (paged); otherwise, or when the
 * disk cannot hold the file, → won't run.
 */
export function hardwareVerdict(totalBytes: number, hardware: HostHardware): RunLevel {
  if (hardware.diskFreeBytes !== undefined && totalBytes + 512 * 1024 ** 2 > hardware.diskFreeBytes) return "no"
  if (
    hardware.vramFreeBytes !== undefined &&
    totalBytes + 1.5 * 1024 ** 3 <= hardware.vramFreeBytes
  )
    return "will"
  if (
    hardware.ramAvailableBytes !== undefined &&
    totalBytes + 1024 ** 3 <= hardware.ramAvailableBytes
  )
    return "likely"
  if (hardware.ramAvailableBytes !== undefined && totalBytes <= hardware.ramAvailableBytes) return "slow"
  if (hardware.vramFreeBytes === undefined && hardware.ramAvailableBytes === undefined) return "likely"
  return "no"
}

/** The Yodia Smart Router models directory (YSR_HOME override honoured). */
export function ysrModelsDir(): string {
  const home = process.env.YSR_HOME?.trim() || join(homedir(), ".yodia-smart-router")
  return join(home, "models")
}

/** Peer model stores the router also scans (registered by path, never copied). */
export function peerModelDirs(): readonly string[] {
  return [
    join(homedir(), ".lmstudio", "models"),
    join(homedir(), ".magnitude", "models"),
    join(homedir(), ".ollama", "models"),
  ]
}

export interface LocalModelFile {
  readonly id: string
  readonly path: string
  readonly bytes: number
  /** True when the file lives in the YSR models dir (download target). */
  readonly inYsrStore: boolean
}

function isProjector(name: string): boolean {
  return /^mmproj[-.]/i.test(name)
}

function scanDir(dir: string, inYsrStore: boolean): LocalModelFile[] {
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith(".gguf") && !isProjector(name) && !name.endsWith(".partial"))
      .map((name) => {
        const full = join(dir, name)
        return { id: name.replace(/\.gguf$/i, ""), path: full, bytes: statSync(full).size, inYsrStore }
      })
      .filter((entry) => Number.isFinite(entry.bytes) && entry.bytes > 0)
      .toSorted((a, b) => a.bytes - b.bytes)
  } catch {
    return []
  }
}

/**
 * Every locally downloaded model: the YSR store first, then peer stores
 * (LM Studio / Magnitude / Ollama). Projectors and partial downloads are
 * skipped. `includePeers: false` keeps the scan to the YSR store (tests).
 */
export function detectLocalModels(options?: { includePeers?: boolean }): LocalModelFile[] {
  const ysr = scanDir(ysrModelsDir(), true)
  if (options?.includePeers === false) return ysr
  const peers = peerModelDirs().flatMap((dir) => scanDir(dir, false))
  const seen = new Set(ysr.map((entry) => entry.path))
  return [...ysr, ...peers.filter((entry) => !seen.has(entry.path))]
}

export interface DownloadProgress {
  readonly bytesDone: number
  readonly bytesTotal: number
  readonly partIndex: number
  readonly partCount: number
  readonly bytesPerSecond: number
}

export type DownloadHandle = {
  readonly promise: Promise<void>
  cancel(): void
}

/** One in-flight download per spec id, so double-clicks cannot interleave writers. */
const inFlight = new Map<string, Promise<void>>()

/**
 * Stream a model's parts into the YSR models directory as `<stem>.gguf.partial`,
 * verifying each part's exact byte count before renaming it into place. A
 * cancelled or failed download never leaves a usable file. YSR's catalog scan
 * registers finished files on its next models request — no import step.
 */
export function downloadLocalModel(
  spec: LocalModelSpec,
  onProgress?: (progress: DownloadProgress) => void,
): DownloadHandle {
  const existing = inFlight.get(spec.id)
  if (existing) return { promise: existing, cancel: () => undefined }
  const controller = new AbortController()
  const directory = ysrModelsDir()
  const stemOf = (url: string) => url.split("/").pop()!.replace(/\.gguf$/i, "")
  const promise = (async () => {
    mkdirSync(directory, { recursive: true })
    let doneBefore = 0
    for (let index = 0; index < spec.parts.length; index++) {
      const part = spec.parts[index]!
      const stem = stemOf(part.url)
      const destination = join(directory, `${stem}.gguf`)
      if (existsSync(destination) && statSync(destination).size === part.bytes) {
        doneBefore += part.bytes
        onProgress?.({
          bytesDone: doneBefore,
          bytesTotal: spec.totalBytes,
          partIndex: index + 1,
          partCount: spec.parts.length,
          bytesPerSecond: 0,
        })
        continue
      }
      const partial = `${destination}.partial`
      const response = await fetch(part.url, { signal: controller.signal, redirect: "follow" })
      if (!response.ok || response.body === null) {
        throw new Error(`download failed: HTTP ${response.status} for ${part.url}`)
      }
      const writer = await Bun.file(partial).writer()
      let bytes = 0
      let sentAt = Date.now()
      let sentBytes = 0
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength
        await writer.write(chunk)
        const now = Date.now()
        if (now - sentAt >= 250) {
          const bytesPerSecond = ((bytes - sentBytes) * 1000) / Math.max(1, now - sentAt)
          sentAt = now
          sentBytes = bytes
          onProgress?.({
            bytesDone: doneBefore + bytes,
            bytesTotal: spec.totalBytes,
            partIndex: index + 1,
            partCount: spec.parts.length,
            bytesPerSecond,
          })
        }
      }
      await writer.end()
      if (bytes !== part.bytes) {
        unlinkSync(partial)
        throw new Error(`download failed: ${stem} expected ${part.bytes} bytes, got ${bytes}`)
      }
      renameSync(partial, destination)
      doneBefore += part.bytes
    }
  })()
  const tracked = promise.catch((error: unknown) => {
    // A failed or cancelled download must not leave partials behind.
    try {
      for (const part of spec.parts) {
        unlinkSync(join(directory, `${stemOf(part.url)}.gguf.partial`))
      }
    } catch {
      /* best effort */
    }
    throw error
  })
  inFlight.set(spec.id, tracked)
  void tracked.finally(() => inFlight.delete(spec.id))
  return { promise: tracked, cancel: () => controller.abort() }
}

export const DEFAULT_YSR_PORT = 18765

export function ysrPort(): number {
  const raw = Number.parseInt(process.env.YSR_PORT ?? "", 10)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_YSR_PORT
}

/** Whether a Yodia Smart Router is serving on the port (fast health probe). */
export async function ysrRunning(port = ysrPort()): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(2000),
    })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Fetch the router's live model list (this also triggers YSR's catalog scan,
 * so freshly downloaded files appear), returning the id whose stem matches a
 * downloaded part — the exact id EVO must select (`engine/<id>`).
 */
export async function findYsrModelId(stems: readonly string[], port = ysrPort()): Promise<string | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return undefined
    const data = (await response.json()) as { data?: Array<{ id?: string }> }
    const ids = (data.data ?? []).map((entry) => entry.id ?? "").filter(Boolean)
    for (const stem of stems) {
      const base = stem.replace(/-\d{5}-of-\d{5}$/, "")
      const match = ids.find((id) => {
        const bare = id.replace(/^engine\//, "")
        return bare === stem || bare === base || bare.startsWith(base)
      })
      if (match) return match
    }
    return undefined
  } catch {
    return undefined
  }
}

/** Ask the router to load a model into the engine right away (warm-up). */
export async function warmupYsrEngine(modelId: string, port = ysrPort()): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${port}/v1/ysr/engine/load`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model_id: modelId.replace(/^engine\//, "") }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    /* warm-up is best-effort; the first message loads it anyway */
  }
}

/** GB label for badges and sizes (binary GiB would overstate disk reality). */
export function formatGb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`
}