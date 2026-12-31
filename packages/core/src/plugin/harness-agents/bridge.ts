import { AgentHarness } from "@opencode/schema/agent-harness"
import { openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** How much stdout a harness may produce before EVO stops reading it. */
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const MAX_ERROR_BYTES = 64 * 1024
/** How long to wait for another process's invocation of the same harness to finish. */
const LOCK_WAIT_MS = 60_000

export type Bridge = {
  /** The OpenAI-compatible base URL a provider points at for one harness. */
  baseURL: (harnessID: string) => string
  token: string
  stop: () => void
}

/**
 * A loopback bridge that turns each enabled harness CLI into an OpenAI-compatible chat model:
 * every request flattens the conversation into one prompt, runs the harness headlessly, and
 * returns its answer as a completion. The harness keeps its own brain and tools; EVO sees a model.
 */
export type HarnessInvocation = AgentHarness.Contract | AgentHarness.Service

export function startBridge(input: {
  token: string
  /** Resolves the invocation (CLI contract or HTTP service) for a harness id at request time, so config changes need no restart. */
  resolve: (harnessID: string) => HarnessInvocation | undefined
  timeoutMs: number
}): Bridge {
  // Harness CLIs are single-process affairs: a second concurrent run of
  // the same harness (from two sessions) would collide on its own state,
  // so the second request is refused outright instead of racing the first.
  const running = new Set<string>()
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      const match = url.pathname.match(/^\/harness\/([^/]+)\/v1\/(chat\/completions|models)$/)
      if (!match) return json({ error: { message: "Not found" } }, 404)
      const [, harnessID, route] = match
      if (!tokenMatches(request.headers.get("authorization"), input.token))
        return json({ error: { message: "Unauthorized" } }, 401)
      const invocation = input.resolve(harnessID)
      if (!invocation)
        return json(
          { error: { message: `Harness "${harnessID}" is not enabled or has no verified contract` } },
          404,
        )
      if (route === "models")
        return json({
          object: "list",
          data: [{ id: "default", object: "model", created: 0, owned_by: "evo" }],
        })
      if (running.has(harnessID))
        return json(
          { error: { message: `Harness "${harnessID}" is already running; harness agents run one at a time. Wait for it to finish.` } },
          409,
        )
      running.add(harnessID)
      try {
        // The Set serializes only this process; a second server process would
        // start a second bridge, so the run also takes a cross-process file
        // lock. A lock whose PID is dead (crashed server) is stale and reclaimed.
        const lock = await acquireLock(join(tmpdir(), `evo-harness-${harnessID}.lock`), LOCK_WAIT_MS)
        if (!lock)
          return json(
            { error: { message: `Harness "${harnessID}" is already running in another process; harness agents run one at a time. Wait for it to finish.` } },
            409,
          )
        try {
          return await handleChat(request, invocation, harnessID, input.timeoutMs)
        } finally {
          releaseLock(join(tmpdir(), `evo-harness-${harnessID}.lock`))
        }
      } finally {
        running.delete(harnessID)
      }
    },
  })
  return {
    baseURL: (harnessID) => `http://127.0.0.1:${server.port}/harness/${harnessID}/v1`,
    token: input.token,
    stop: () => server.stop(true),
  }
}

async function handleChat(
  request: Request,
  invocation: HarnessInvocation,
  harnessID: string,
  timeoutMs: number,
) {
  let body: { messages?: unknown; stream?: unknown; harnessModel?: unknown }
  try {
    body = (await request.json()) as { messages?: unknown; stream?: unknown; harnessModel?: unknown }
  } catch {
    return json({ error: { message: "Invalid JSON body" } }, 400)
  }
  const messages = Array.isArray(body.messages) ? body.messages : []
  const outcome =
    "baseURL" in invocation
      ? await runService(invocation, flatten(messages), timeoutMs, modelConfigFromUnknown(body.harnessModel))
      : await runContract(invocation, flatten(messages), timeoutMs)
  if (outcome.error) return json({ error: { message: outcome.error } }, 502)
  const text = outcome.text ?? ""
  if (body.stream !== true)
    return json({
      id: `chatcmpl-${crypto.randomUUID()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: harnessID,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    })
  const encoder = new TextEncoder()
  const chunk = (delta: Record<string, unknown>, finish: string | null) =>
    `data: ${JSON.stringify({
      id: `chatcmpl-${crypto.randomUUID()}`,
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model: harnessID,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(chunk({ role: "assistant", content: text }, null)))
        controller.enqueue(encoder.encode(chunk({}, "stop")))
        controller.enqueue(encoder.encode("data: [DONE]\n\n"))
        controller.close()
      },
    }),
    { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } },
  )
}

/** One harness invocation: spawn, feed the prompt, collect the answer, enforce the timeout. */
async function runContract(
  contract: AgentHarness.Contract,
  prompt: string,
  timeoutMs: number,
): Promise<{ text?: string; error?: string }> {
  const argv = contract.argv.map((part) => (part === "{prompt}" ? prompt : part))
  const proc = Bun.spawn(argv, {
    stdout: "pipe",
    stderr: "pipe",
    stdin: contract.prompt === "stdin" ? "pipe" : "ignore",
  })
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    proc.kill(9)
  }, timeoutMs)
  try {
    if (contract.prompt === "stdin" && proc.stdin) {
      const stdin = proc.stdin as { write?: (data: string) => void; end?: () => void } | null
      stdin?.write?.(prompt)
      stdin?.end?.()
    }
    // Read both pipes concurrently: awaiting stdout first deadlocks a
    // stderr-heavy harness once the stderr pipe buffer fills.
    const [stdout, stderr] = await Promise.all([
      readCapped(proc.stdout, MAX_OUTPUT_BYTES),
      readCapped(proc.stderr, MAX_ERROR_BYTES),
    ])
    const code = await proc.exited
    if (expired) return { error: `Harness timed out after ${Math.round(timeoutMs / 1000)}s` }
    if (code !== 0) return { error: excerpt(stderr) || `Harness exited with code ${code}` }
    if (contract.output === "json") {
      try {
        const parsed: unknown = JSON.parse(stdout.trim())
        const failure = envelopeError(parsed)
        if (failure) return { error: failure }
        return { text: envelopeText(parsed) ?? stdout }
      } catch {
        return { text: stdout }
      }
    }
    return { text: stdout }
  } finally {
    clearTimeout(timer)
  }
}

/** API tokens picked from a service harness' settings, by base URL. */
const serviceTokens = new Map<string, string>()

/** Normalize the `harnessModel` native option on a chat request into a model config, or undefined. */
function modelConfigFromUnknown(value: unknown): AgentHarness.ModelConfig | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  if (typeof record.provider !== "string" || !record.provider.trim()) return undefined
  if (typeof record.name !== "string" || !record.name.trim()) return undefined
  const kwargs =
    record.kwargs && typeof record.kwargs === "object" && !Array.isArray(record.kwargs)
      ? (record.kwargs as Record<string, unknown>)
      : {}
  return {
    provider: record.provider.trim(),
    name: record.name.trim(),
    ...(typeof record.apiBase === "string" && record.apiBase.trim() ? { apiBase: record.apiBase.trim() } : {}),
    ...(typeof record.apiKey === "string" && record.apiKey.trim() ? { apiKey: record.apiKey.trim() } : {}),
    ...(Object.keys(kwargs).length ? { kwargs: kwargs as Record<string, never> } : {}),
  }
}

/** A CSRF session against a service harness' web API, or undefined when unavailable. */
type CsrfSession = { token: string; cookie: string }

/**
 * Open a CSRF session: fetch the token endpoint with an Origin header and
 * keep its session cookie, so session-only endpoints (settings, model
 * config) answer instead of rejecting the call.
 */
async function openCsrfSession(base: string, csrfPath: string): Promise<CsrfSession | undefined> {
  try {
    const response = await fetch(`${base}${csrfPath}`, {
      headers: { origin: base },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return undefined
    const body = (await response.json()) as { ok?: boolean; token?: string }
    const cookie = (response.headers.getSetCookie?.() ?? []).map((entry) => entry.split(";")[0]).join("; ")
    if (body.ok === false || typeof body.token !== "string" || !body.token) return undefined
    return { token: body.token, cookie }
  } catch {
    return undefined
  }
}

/** Push one model into a service harness' chat or utility slot; best effort. */
async function pushModel(
  base: string,
  model: AgentHarness.ModelConfig,
  slot: "chat_model" | "utility_model",
  ctxLength: number,
  ctxKey: "ctx_history" | "ctx_input",
  csrfPath = "/api/csrf_token",
  modelConfigPath = "/api/plugins/_model_config/model_config_set",
): Promise<void> {
  const session = await openCsrfSession(base, csrfPath)
  if (!session) return
  try {
    const response = await fetch(`${base}${modelConfigPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: base,
        "X-CSRF-Token": session.token,
        ...(session.cookie ? { cookie: session.cookie } : {}),
      },
      body: JSON.stringify({
        config: {
          [slot]: {
            provider: model.provider,
            name: model.name,
            api_base: model.apiBase ?? "",
            ...(model.apiKey ? { api_key: model.apiKey } : {}),
            ctx_length: ctxLength,
            [ctxKey]: 0.7,
            ...(model.kwargs ? { kwargs: model.kwargs } : {}),
          },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return
  } catch {
    // Best effort: the harness keeps its previous model.
  }
}

/** Sync the chat and utility models configured on a service harness. */
async function syncServiceModels(
  service: AgentHarness.Service,
  base: string,
  override?: AgentHarness.ModelConfig,
): Promise<void> {
  const chat = override ?? service.chatModel
  if (!chat) return
  await pushModel(
    base,
    chat,
    "chat_model",
    262_144,
    "ctx_history",
    service.csrfPath,
    service.modelConfigPath,
  )
  const utility = override ?? service.utilityModel ?? chat
  await pushModel(
    base,
    utility,
    "utility_model",
    262_144,
    "ctx_input",
    service.csrfPath,
    service.modelConfigPath,
  )
}

/**
 * One service-harness invocation: POST the flattened prompt to its message
 * endpoint and read the answer field. On a 401 without a token, or when the
 * cached token stops working, the token is picked from the settings endpoint
 * and the call is retried once; a persistent 401 tells the user where the
 * token is set, since the settings call can be CSRF-gated. When the harness
 * defines a chat model, it is pushed into the harness first.
 */
export async function runService(
  service: AgentHarness.Service,
  prompt: string,
  timeoutMs: number,
  modelOverride?: AgentHarness.ModelConfig,
): Promise<{ text?: string; error?: string }> {
  const base = service.baseURL.replace(/\/+$/, "")
  await syncServiceModels(service, base, modelOverride)
  const call = async (token: string | undefined) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(`${base}${service.messagePath}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { "X-API-KEY": token } : {}),
        },
        body: JSON.stringify({ message: prompt }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }
  }
  let response = await call(service.apiKey ?? serviceTokens.get(base)).catch((error) => {
    if (error instanceof DOMException && error.name === "TimeoutError")
      return new Response("timed out", { status: 504 })
    return new Response("unreachable", { status: 502 })
  })
  if (response.status === 401) {
    if (service.apiKey)
      return {
        error: `Harness endpoint at ${base} rejected the configured API key (401): check the apiKey under /harnesses.`,
      }
    const token = await settingsToken(base, service.settingsPath, service.csrfPath)
    if (!token)
      return {
        error: `Harness endpoint at ${base} rejected the request (401): set its API key under /harnesses.`,
      }
    serviceTokens.set(base, token)
    response = await call(token)
  }
  if (!response.ok) return { error: `Harness endpoint at ${base} answered ${response.status}` }
  try {
    const body = (await response.json()) as Record<string, unknown>
    if (typeof body.error === "string") return { error: body.error }
    const text = body[service.responseField]
    return typeof text === "string" && text ? { text } : { error: "Harness endpoint returned no answer text" }
  } catch {
    return { error: "Harness endpoint returned a non-JSON answer" }
  }
}

/** The API token out of a service harness' settings JSON, or undefined when unavailable. */
async function settingsToken(
  base: string,
  settingsPath: string,
  csrfPath: string | undefined,
): Promise<string | undefined> {
  try {
    const response = await fetch(`${base}${settingsPath}`, {
      headers: { origin: base },
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) {
      // CSRF-gated: fetch a session and retry with the token.
      const session = await openCsrfSession(base, csrfPath ?? "/api/csrf_token")
      if (!session) return undefined
      const authed = await fetch(`${base}${settingsPath}`, {
        headers: {
          origin: base,
          "X-CSRF-Token": session.token,
          ...(session.cookie ? { cookie: session.cookie } : {}),
        },
        signal: AbortSignal.timeout(5_000),
      })
      if (!authed.ok) return undefined
      const body = (await authed.json()) as { settings?: Record<string, unknown> }
      const token = body.settings?.mcp_server_token
      return typeof token === "string" && token ? token : undefined
    }
    const body = (await response.json()) as { settings?: Record<string, unknown> }
    const token = body.settings?.mcp_server_token
    return typeof token === "string" && token ? token : undefined
  } catch {
    return undefined
  }
}

/** Flattens an OpenAI-style conversation into the single prompt a harness CLI takes. */
export function flatten(messages: readonly unknown[]): string {
  const parts: string[] = []
  for (const message of messages) {
    if (!message || typeof message !== "object") continue
    const record = message as { role?: unknown; content?: unknown; tool_calls?: unknown }
    const role = typeof record.role === "string" ? record.role : "user"
    const text = typeof record.content === "string" ? record.content : contentText(record.content)
    const calls = toolCallText(record.tool_calls)
    if ((text === undefined || text === "") && calls === undefined) continue
    parts.push(`${role}: ${[text, calls].filter(Boolean).join("\n")}`)
  }
  return parts.join("\n\n")
}

/** Renders a message's tool calls as readable text; undefined when the message made none. */
function toolCallText(toolCalls: unknown): string | undefined {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return undefined
  const rendered = toolCalls
    .flatMap((call) => {
      if (!call || typeof call !== "object") return []
      const fn = (call as { function?: unknown }).function
      if (!fn || typeof fn !== "object") return []
      const name = (fn as { name?: unknown }).name
      const args = (fn as { arguments?: unknown }).arguments
      if (typeof name !== "string" || name === "") return []
      return [`called tool ${name}${typeof args === "string" && args ? ` with arguments ${args}` : ""}`]
    })
    .join("\n")
  return rendered === "" ? undefined : rendered
}

function contentText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  const parts = content.flatMap((part) => {
    if (!part || typeof part !== "object") return []
    const record = part as { type?: unknown; text?: unknown; image_url?: unknown }
    if (typeof record.text === "string") return [record.text]
    // Images survive as a placeholder: the harness cannot see the pixels, but
    // it knows an image was attached and where it lives.
    if (record.type === "image_url" || record.type === "input_image") {
      const url =
        record.image_url && typeof record.image_url === "object"
          ? (record.image_url as { url?: unknown }).url
          : undefined
      return [typeof url === "string" && url ? `[image: ${url}]` : "[image]"]
    }
    return []
  })
  return parts.join("\n") || undefined
}

/** OpenClaw-style envelopes carry their own ok/error; surface them as harness errors. */
function envelopeError(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as { ok?: unknown; error?: unknown }
  if (record.ok === false) {
    const error = record.error
    if (typeof error === "string") return error
    if (error && typeof error === "object") {
      const message = (error as { message?: unknown }).message
      if (typeof message === "string") return message
    }
    return "Harness reported a failure"
  }
  return undefined
}

function envelopeText(value: unknown): string | undefined {
  if (typeof value === "string") return value
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  for (const key of ["text", "content", "message", "response", "output", "result"]) {
    const found = record[key]
    if (typeof found === "string" && found.trim() !== "") return found
    if (Array.isArray(found)) {
      const joined = found
        .flatMap((item) => {
          if (!item || typeof item !== "object") return []
          const text = (item as { text?: unknown }).text
          return typeof text === "string" && text !== "" ? [text] : []
        })
        .join("\n")
      if (joined !== "") return joined
    }
  }
  return undefined
}

async function readCapped(stream: ReadableStream<Uint8Array> | null, cap: number) {
  if (!stream) return ""
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    if (size >= cap) {
      // Drain and discard past the cap instead of cancelling: cancelling
      // closes the pipe and SIGPIPEs a still-writing harness, losing its
      // exit code. The timeout in runContract bounds an endless stream.
      truncated = true
      continue
    }
    const room = cap - size
    if (value.length > room) {
      chunks.push(value.slice(0, room))
      size = cap
      truncated = true
    } else {
      chunks.push(value)
      size += value.length
    }
  }
  const text = new TextDecoder().decode(concat(chunks))
  return truncated ? `${text}\n[EVO: harness output truncated]` : text
}

function concat(chunks: readonly Uint8Array[]) {
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const joined = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.length
  }
  return joined
}

function excerpt(stderr: string) {
  const trimmed = stderr.trim()
  if (trimmed === "") return undefined
  return trimmed.length > 2000 ? `${trimmed.slice(0, 2000)}…` : trimmed
}

/** Constant-time-ish bearer check: no early exit on length or first mismatch. */
function tokenMatches(authorization: string | null, token: string) {
  const expected = `Bearer ${token}`
  const given = authorization ?? ""
  const length = Math.max(expected.length, given.length)
  let diff = expected.length ^ given.length
  for (let i = 0; i < length; i++) diff |= (expected.charCodeAt(i) || 0) ^ (given.charCodeAt(i) || 0)
  return diff === 0
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  })
}

/**
 * Takes an exclusive file lock, waiting for a live holder until the deadline.
 * Returns false when the lock is still held then; a lock whose PID is dead
 * (crashed holder) is stale and reclaimed immediately.
 */
async function acquireLock(path: string, waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      const fd = openSync(path, "wx")
      writeFileSync(fd, `${process.pid}`)
      return true
    } catch (error) {
      if ((error as { code?: string })?.code !== "EEXIST") throw error
      let holder: number | undefined
      try {
        holder = Number(readFileSync(path, "utf8").trim())
      } catch {
        holder = undefined
      }
      if (!holder || holder === process.pid) {
        try {
          unlinkSync(path)
        } catch {}
        continue
      }
      try {
        process.kill(holder, 0)
        // Holder is alive; wait for it, bounded by the deadline.
        if (Date.now() > deadline) return false
        await Bun.sleep(100)
      } catch (error) {
        // ESRCH: holder is gone, so the lock is stale — reclaim immediately.
        if ((error as { code?: string })?.code === "ESRCH") {
          try {
            unlinkSync(path)
          } catch {}
          continue
        }
        // EPERM (exists, not ours) or anything else: keep waiting.
        if (Date.now() > deadline) return false
        await Bun.sleep(100)
      }
    }
  }
}

function releaseLock(path: string) {
  try {
    unlinkSync(path)
  } catch {}
}