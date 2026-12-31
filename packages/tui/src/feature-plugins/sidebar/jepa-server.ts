import { existsSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import type { Subprocess } from "bun"
import { readHostMemory } from "./jepa-models"

/**
 * EVO's dedicated JEPA llama-server: a second, small model process beside
 * the agent's own backend, so JEPA runs in true parallel instead of evicting
 * the agent's model through YSR's exclusive engine. Placement is decided from
 * live memory: full GPU when the free VRAM fits weights + KV/scratch, else
 * CPU-only with mmap'd weights (llama.cpp pages them through RAM like
 * Magnitude's RAM offload, and the 62 GiB host absorbs it easily).
 *
 * The binary prefers YSR's managed CUDA build when present, else any
 * `llama-server` on PATH. One process at a time; it dies with the TUI.
 */

export interface JepaServerState {
  readonly baseURL: string | undefined
  readonly gpu: boolean
  readonly binary: string | undefined
}

let child: Subprocess | undefined
let childModel: string | undefined
let state: JepaServerState = { baseURL: undefined, gpu: false, binary: undefined }
let starting: Promise<JepaServerState> | undefined
let failedAt = 0
let signalsArmed = false

export function jepaServerState(): JepaServerState {
  return state
}



function publish(next: JepaServerState) {
  state = next
}

/** YSR's managed CUDA llama-server first, then PATH. */
export function resolveLlamaServerBinary(): string | undefined {
  const managed = join(homedir(), ".yodia-smart-router", "bin", "llama-server")
  if (existsSync(managed)) return managed
  return Bun.which("llama-server") ?? undefined
}

function pickPort(): number {
  // Fixed base, bumped when busy: 18791 avoids YSR (:18765/:18766), Ollama
  // (:11434), LM Studio (:1234), vLLM (:8000) and llama.cpp (:8080).
  for (let port = 18791; port < 18801; port++) {
    try {
      const listener = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("ok") })
      listener.stop(true)
      return port
    } catch {
      /* busy; try the next */
    }
  }
  return 18791
}

/** llama-server argv from live memory: full GPU when it fits, else CPU-only. */
export function buildServerArgs(modelPath: string, vramFreeBytes: number | undefined, port: number): string[] {
  const args = [
    "-m",
    modelPath,
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--ctx-size",
    "4096",
    "--no-webui",
  ]
  const fitsGpu = vramFreeBytes !== undefined && 2.5 * 1024 ** 3 <= vramFreeBytes
  args.push("--n-gpu-layers", fitsGpu ? "99" : "0")
  return args
}

/** Start (or return the running) dedicated JEPA server; undefined when no binary exists.
 * Follows the requested model: a running server serving a different GGUF is replaced,
 * and a failed start backs off instead of retrying every tick. */
export function ensureJepaServer(modelPath: string): Promise<JepaServerState | undefined> {
  if (state.baseURL !== undefined && childModel === modelPath) return Promise.resolve(state)
  if (starting) return starting
  const binary = resolveLlamaServerBinary()
  if (!binary) return Promise.resolve(undefined)
  if (childModel !== undefined && childModel !== modelPath) stopJepaServer()
  if (Date.now() - failedAt < 30_000) return Promise.resolve(undefined)
  const port = pickPort()
  // Probe host memory only when actually starting, never on a policy tick.
  const vramFreeBytes = readHostMemory().vramFreeBytes
  starting = (async () => {
    const proc = Bun.spawn([binary, ...buildServerArgs(modelPath, vramFreeBytes, port)], {
      stdout: "ignore",
      stderr: "ignore",
    })
    child = proc
    childModel = modelPath
    armExitHooks(proc)
    const baseURL = `http://127.0.0.1:${port}/v1`
    // llama-server loads the GGUF before it binds; wait for health.
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      if (proc.exitCode !== null) break
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })
        if (response.ok) {
          failedAt = 0
          publish({ baseURL, gpu: vramFreeBytes !== undefined && 2.5 * 1024 ** 3 <= vramFreeBytes, binary })
          starting = undefined
          return state
        }
      } catch {
        /* not up yet */
      }
      await Bun.sleep(250)
    }
    child = undefined
    childModel = undefined
    failedAt = Date.now()
    publish({ baseURL: undefined, gpu: false, binary })
    starting = undefined
    throw new Error("JEPA llama-server did not become healthy")
  })()
  return starting
}

/** The child must not outlive the TUI on any exit path, including signals. Registered
 * once per process; each handler kills the child, disarms itself, then restores the
 * platform default so the TUI still terminates normally. */
let killChildProc: (() => void) | undefined
function armExitHooks(proc: Subprocess) {
  if (signalsArmed) return
  signalsArmed = true
  const kill = () => {
    killChildProc?.()
    killChildProc = undefined
  }
  killChildProc = kill
  process.once("exit", kill)
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    try {
      process.on(signal, () => {
        kill()
        process.removeAllListeners(signal)
        process.kill(process.pid, signal)
      })
    } catch {
      /* platform may not support */
    }
  }
}

/** Stop the dedicated server (JEPA switched off, or the model removed). */
export function stopJepaServer() {
  if (child) {
    try {
      child.kill()
    } catch {
      /* already gone */
    }
    child = undefined
  }
  childModel = undefined
  if (state.baseURL !== undefined || state.binary !== undefined) publish({ baseURL: undefined, gpu: false, binary: undefined })
}
