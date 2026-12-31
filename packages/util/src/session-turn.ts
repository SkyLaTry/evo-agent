export * as SessionTurn from "./session-turn.js"

/** The fields of a session message that turn measurements read. Client session messages satisfy it as they are. */
export interface Message {
  readonly id: string
  readonly type: string
  readonly time: {
    readonly created: number
    /** When the provider streamed the first output token; steps recorded before this existed leave it unset. */
    readonly firstToken?: number
    readonly streamed?: number
    readonly completed?: number
  }
  readonly tokens?: {
    readonly input?: number
    readonly output: number
    readonly reasoning: number
    readonly cache?: { readonly read: number; readonly write: number }
  }
  readonly content?: readonly {
    readonly type: string
    readonly text?: string
    /** Streaming tool-call arguments (a string while streaming; a parsed record once complete). */
    readonly state?: { readonly input?: unknown }
  }[]
}

export interface Options {
  /** The position of `message` in `messages`. Reactive callers should pass it so the lookup does not read every message. */
  readonly index?: number
  /**
   * Whether the session has no idle markers, so a turn ends at the next prompt. Reactive callers should pass it from a
   * shared memo: the default scans every message, which subscribes the caller to the whole history.
   */
  readonly legacy?: boolean
}

/** Milliseconds from the prompt that started the turn until `message` completed, or 0 while it runs. */
export function duration(messages: readonly Message[], message: Message, options: Options = {}) {
  if (message.time.completed === undefined) return 0
  const index = options.index ?? messages.findIndex((item) => item.id === message.id)
  const input =
    messages[inputIndex(messages, index === -1 ? messages.length : index, options.legacy ?? legacy(messages))]
  return Math.max(0, message.time.completed - (input?.time.created ?? message.time.created))
}

/**
 * The fastest rate a step's first-token window is trusted to show. Providers can deliver tokens they generated before
 * their first output event, such as a buffered tool call, in one burst; dividing those tokens by the burst alone
 * reports rates no provider decodes at.
 */
const MAX_DECODE_TOKENS_PER_SECOND = 3_000

/**
 * Streamed reasoning text shorter than this per reported reasoning token means the provider reasoned out of view, as
 * with hidden or summarized thinking. Full reasoning streams at roughly 1.5 to 4 characters per token.
 */
const MIN_REASONING_CHARACTERS_PER_TOKEN = 1

/**
 * The settled output and reasoning tokens per second of a turn, from recorded usage and stream windows, or
 * undefined until every step in the turn has streamed. This is a turn average: it is the right number for a
 * completed step, not a reading of current speed. Live speed while a step streams comes from
 * `createLiveRateTracker` sampled with `estimateLiveTokens` — a rolling window, so a fast current step is not
 * diluted by earlier, slower steps in the same turn.
 *
 * Each step counts from its first streamed token to the end of the response body, so the wait for that first token
 * (time to first token) is not divided into the output rate. A step counts from request dispatch instead when some of
 * its tokens were generated before its first output event, because it reasoned out of view or its tokens could not
 * have been decoded in that window, and so do steps recorded before `time.firstToken` existed.
 */
export function tokensPerSecond(messages: readonly Message[], message: Message, options: Options = {}) {
  const steps = turnSteps(messages, message, options)
  const durations = steps.flatMap((step) => {
    const end = step.time.streamed
    if (end === undefined) return []
    const request = Math.max(0, end - step.time.created)
    if (step.time.firstToken === undefined || hiddenReasoning(step)) return [request]
    const decode = Math.max(0, end - step.time.firstToken)
    return [stepTokens(step) > (decode / 1_000) * MAX_DECODE_TOKENS_PER_SECOND ? request : decode]
  })
  if (steps.length === 0 || durations.length !== steps.length) return
  const output = steps.reduce((total, step) => total + stepTokens(step), 0)
  const total = durations.reduce((sum, value) => sum + value, 0)
  if (output <= 0 || total <= 0) return
  // Aggregate before dividing so each step is weighted by its provider-active duration.
  return output / (total / 1_000)
}

/** Characters per token when estimating in-flight output from streamed prose/reasoning (see `context-usage-classify`). */
const LIVE_TEXT_CHARACTERS_PER_TOKEN = 4.0
/** Characters per token when estimating in-flight output from streamed tool-call JSON. */
const LIVE_TOOL_CHARACTERS_PER_TOKEN = 3.5

/**
 * A live rate over a rolling window, sampled with `estimateLiveTokens` as content streams in.
 * The rate is the token delta between the oldest and newest samples inside the window, so it
 * reads the current generation speed and ages out pauses and earlier, slower stretches instead
 * of averaging them into the reading. Callers note a sample on each tick (or stream event) and
 * reset when the tracked step changes; `rate()` prunes samples older than the window relative
 * to `now`, so a step that has stopped producing shows no rate rather than a stale one.
 */
export function createLiveRateTracker(windowMs = 2000) {
  const samples: { t: number; tokens: number }[] = []
  const prune = (now: number) => {
    while (samples.length > 1 && now - samples[0]!.t > windowMs) samples.shift()
  }
  return {
    note(tokens: number, now = Date.now()) {
      // Keep the cumulative count monotonic: a content reset (e.g. a retry) must not
      // make the window read a dip as a burst.
      const value = samples.at(-1) && tokens < samples.at(-1)!.tokens ? samples.at(-1)!.tokens : tokens
      samples.push({ t: now, tokens: value })
      prune(now)
    },
    rate(now = Date.now()): number | undefined {
      prune(now)
      if (samples.length < 2) return undefined
      const dt = (samples.at(-1)!.t - samples[0]!.t) / 1_000
      if (dt <= 0) return undefined
      return Math.max(0, (samples.at(-1)!.tokens - samples[0]!.tokens) / dt)
    },
    reset() {
      samples.length = 0
    },
  }
}

/**
 * Tokens generated by a still-streaming step, for live rate sampling: reported usage when the
 * provider has supplied it, otherwise an estimate from the streamed content (text and reasoning
 * at 4 chars/token, tool-call JSON at 3.5). Usage is only recorded when a step ends, so the
 * estimate is what a live counter has to work with; settled rates use reported usage instead.
 */
export function estimateLiveTokens(step: Message) {
  const reported = stepTokens(step)
  if (reported > 0) return reported
  if (!step.content) return 0
  let text = 0
  let tool = 0
  for (const part of step.content) {
    if (part.type === "tool") {
      if (typeof part.state?.input === "string") tool += part.state.input.length
    } else {
      text += part.text?.length ?? 0
    }
  }
  return Math.round(text / LIVE_TEXT_CHARACTERS_PER_TOKEN + tool / LIVE_TOOL_CHARACTERS_PER_TOKEN)
}

/**
 * Prompt cache hit percentage `cache.read / (input + cache.read + cache.write) * 100`,
 * or undefined when the step has no prompt tokens. Keeps one decimal between 99% and 100%
 * (e.g. `99.9`) so near-full warm cache hits stay visibly distinct from 100%.
 */
export function cacheHitPercent(
  tokens:
    | {
        readonly input?: number
        readonly cache?: { readonly read: number; readonly write: number }
      }
    | undefined,
): number | undefined {
  if (!tokens?.cache) return undefined
  const read = Math.max(0, tokens.cache.read)
  const write = Math.max(0, tokens.cache.write)
  const input = Math.max(0, tokens.input ?? 0)
  const prompt = input + read + write
  if (prompt <= 0) return undefined
  const raw = (read / prompt) * 100
  if (raw >= 99 && raw < 100) return Math.floor(raw * 10) / 10
  return Math.round(raw)
}

function hiddenReasoning(step: Message) {
  const reasoning = step.tokens?.reasoning ?? 0
  if (reasoning <= 0 || step.content === undefined) return false
  const streamed = step.content.reduce(
    (total, part) => total + (part.type === "reasoning" ? (part.text?.length ?? 0) : 0),
    0,
  )
  return streamed < reasoning * MIN_REASONING_CHARACTERS_PER_TOKEN
}

function stepTokens(step: Message) {
  return (step.tokens?.output ?? 0) + (step.tokens?.reasoning ?? 0)
}

export function legacy(messages: readonly Message[]) {
  return !messages.some((message) => message.type === "idle")
}

function turnSteps(messages: readonly Message[], message: Message, options: Options) {
  const index = options.index ?? messages.findIndex((item) => item.id === message.id)
  const end = index === -1 ? messages.length : index + 1
  const start = inputIndex(messages, end, options.legacy ?? legacy(messages))
  return messages.slice(start + 1, end).filter((item) => item.type === "assistant")
}

function inputIndex(messages: readonly Message[], end: number, legacy: boolean) {
  // Reading a sliced prefix subscribes every caller to unrelated historical messages, so walk
  // back only as far as the turn boundary: the nearest input in legacy sessions, otherwise the
  // first input after the previous idle marker.
  let input = -1
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type === "idle") return input
    if (message.type !== "user" && message.type !== "synthetic") continue
    if (legacy) return index
    input = index
  }
  return input
}
