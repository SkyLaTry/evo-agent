import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"

/**
 * Curated JEPA policy models: small instruction/chat GGUFs that can answer
 * the one-JSON-action contract. Sizes are the exact Hugging Face object sizes;
 * runnability is computed against the live host, never hardcoded.
 */
export interface JepaModelSpec {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly quant: string
  readonly url: string
  /** Exact file size in bytes (HF object size, verified 2026-12-25). */
  readonly bytes: number
  readonly note: string
}

export const JEP_MODELS: readonly JepaModelSpec[] = [
  {
    id: "qwen3-0.6b",
    name: "Qwen3-0.6B Q8_0",
    family: "Qwen3",
    quant: "Q8_0",
    url: "https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf",
    bytes: 639_446_688,
    note: "Smallest; comfortable CPU-only, tight on free VRAM.",
  },
  {
    id: "llama-3.2-1b",
    name: "Llama-3.2-1B-Instruct Q4_K_M",
    family: "Llama",
    quant: "Q4_K_M",
    url: "https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf",
    bytes: 807_694_464,
    note: "Good balance; CPU-only or leftover VRAM.",
  },
  {
    id: "qwen2.5-1.5b",
    name: "Qwen2.5-1.5B-Instruct Q4_K_M",
    family: "Qwen2.5",
    quant: "Q4_K_M",
    url: "https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf",
    bytes: 986_048_768,
    note: "Solid JSON discipline at ~1 GiB.",
  },
  {
    id: "llama-3.2-3b",
    name: "Llama-3.2-3B-Instruct Q4_K_M",
    family: "Llama",
    quant: "Q4_K_M",
    url: "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf",
    bytes: 2_019_377_696,
    note: "Needs RAM offload or free VRAM; still fast on CPU.",
  },
  {
    id: "phi-3-mini",
    name: "Phi-3-mini-4k Q4_K_M",
    family: "Phi-3",
    quant: "Q4_K_M",
    url: "https://huggingface.co/bartowski/Phi-3-mini-4k-instruct-GGUF/resolve/main/Phi-3-mini-4k-instruct-Q4_K_M.gguf",
    bytes: 2_393_231_360,
    note: "Largest; CPU-only with RAM, or GPU when the main model is idle.",
  },
]

export interface HostMemory {
  readonly vramFreeBytes: number | undefined
  readonly ramAvailableBytes: number | undefined
}

/** Free VRAM (MiB) and available RAM (bytes) as the kernel reports them; undefined when unreadable. */
export function readHostMemory(): HostMemory {
  return {
    vramFreeBytes: readVramFreeMiB(),
    ramAvailableBytes: readMemAvailableBytes(),
  }
}

function readVramFreeMiB(): number | undefined {
  if (process.platform !== "linux") return undefined
  try {
    const proc = Bun.spawnSync(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"])
    if (proc.exitCode !== 0) return undefined
    const first = proc.stdout.toString().trim().split("\n")[0]
    const mib = Number.parseInt(first, 10)
    return Number.isFinite(mib) ? mib * 1024 * 1024 : undefined
  } catch {
    return undefined
  }
}

function readMemAvailableBytes(): number | undefined {
  if (process.platform !== "linux") return undefined
  try {
    const raw = readFileSync("/proc/meminfo", "utf8")
    const match = /^MemAvailable:\s+(\d+) kB$/m.exec(raw)
    return match ? Number.parseInt(match[1], 10) * 1024 : undefined
  } catch {
    return undefined
  }
}

export interface Verdict {
  /** Whether the model can run here at all, and how. */
  readonly level: "gpu" | "cpu" | "tight" | "no"
  readonly text: string
}

/**
 * Whether this model runs on this machine, computed from live memory:
 * weights + ~1.5 GiB KV/scratch for a 4k context against free VRAM, or
 * weights + ~1 GiB against available RAM for a CPU-only run (llama.cpp
 * mmaps the weights, so RAM-offload paging works like Magnitude's).
 */
export function verdict(spec: JepaModelSpec, memory: HostMemory): Verdict {
  const weights = spec.bytes
  if (memory.vramFreeBytes !== undefined && weights + 1.5 * 1024 ** 3 <= memory.vramFreeBytes)
    return { level: "gpu", text: "runs in free VRAM" }
  if (memory.ramAvailableBytes !== undefined && weights + 1024 ** 3 <= memory.ramAvailableBytes)
    return { level: "cpu", text: "runs CPU-only (RAM mmap)" }
  if (memory.ramAvailableBytes !== undefined && weights <= memory.ramAvailableBytes)
    return { level: "tight", text: "tight on RAM; may page from disk" }
  if (memory.vramFreeBytes === undefined && memory.ramAvailableBytes === undefined)
    return { level: "tight", text: "host memory unknown" }
  return { level: "no", text: "does not fit in current free memory" }
}

/** EVO's JEPA model directory (XDG data when available). */
export function jepaModelsDir(): string {
  const base = process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")
  return join(base, "evo", "jepa")
}

/** Downloaded JEPA models, smallest first. */
export function localJepaModels(): readonly JepaModelSpec[] {
  const directory = jepaModelsDir()
  if (!existsSync(directory)) return []
  try {
    return readdirSync(directory)
      .filter((entry) => entry.endsWith(".gguf"))
      .map((entry) => {
        const spec = JEP_MODELS.find((model) => `${model.id}.gguf` === entry)
        // The on-disk size is the truth for a downloaded file; the catalog's
        // byte count is only the fallback for a missing one.
        const bytes = statSync(join(directory, entry)).size
        if (spec) return { ...spec, bytes }
        return {
          id: entry.replace(/\.gguf$/, ""),
          name: entry,
          family: "imported",
          quant: "unknown",
          url: "",
          bytes,
          note: "downloaded file",
        }
      })
      .toSorted((a, b) => a.bytes - b.bytes)
  } catch {
    return []
  }
}

/** The on-disk path of a downloaded model, or undefined. */
export function localJepaModelPath(spec: JepaModelSpec): string | undefined {
  const path = join(jepaModelsDir(), `${spec.id}.gguf`)
  return existsSync(path) ? path : undefined
}

/** The on-disk path of any downloaded model by id (curated or imported), or undefined. */
export function localJepaModelFile(id: string): string | undefined {
  const path = join(jepaModelsDir(), `${id}.gguf`)
  return existsSync(path) ? path : undefined
}
