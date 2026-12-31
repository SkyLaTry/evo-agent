export * as RlmInstructions from "./rlm.js"

import { Effect, Schema } from "effect"
import { Instructions } from "./index.js"

const Rlm = Schema.Struct({ enabled: Schema.Boolean })
type Rlm = Schema.Schema.Type<typeof Rlm>

const key = Instructions.Key.make("evo/rlm")
const codec = Schema.toCodecJson(Rlm)

/**
 * EVO RLM is the Recursive Language Models scaffold (Zhang, Kraska &
 * Khattab, arXiv:2512.24601) over OpenCode's Code Mode: the prompt and
 * large inputs live as variables in a persistent REPL environment, and the
 * root model decomposes them programmatically, recursing through `llm()`
 * and `agent()` over snippets and aggregating in the REPL. The mode only
 * forces the Code Mode surface (see `SessionContext.select`); this source
 * teaches the recursive pattern itself, which is what the paper's gains
 * come from. Always present so switching RLM off emits a `removed` delta.
 */
export const make = (on: boolean): Instructions.List =>
  Instructions.make({
    key,
    codec,
    read: Effect.succeed(on ? { enabled: true } : Instructions.removed),
    render: {
      initial: () => ON_TEXT,
      changed: () => undefined,
      removed: () => OFF_TEXT,
    },
  })

const ON_TEXT =
  "RLM is on for this session. Treat large inputs as an external environment, not as prompt text to re-read: load a large file or corpus into a REPL variable once and keep it there. Decompose programmatically — slice, index and search the variable in code, then call `llm()` over snippets for extraction, classification or summarization, or `agent()` when a snippet needs tools or history — and aggregate the results back into REPL variables. Never re-paste large text into a prompt; pass slices. Variables persist across `execute` calls in this session; after a compaction the REPL may be empty, so redefine what you need before using it. Recursion is bounded by the session's subagent depth; keep that in mind before spawning. Give your final answer from the aggregated REPL state, not from a single sub-call. Switching RLM off returns `execute` to stateless per-call mode; the REPL state is preserved and resumes when RLM is switched back on."

const OFF_TEXT =
  "RLM is off: `execute` calls are stateless again (no persistent REPL, and no `agent()`/`llm()` from Code Mode unless the global flags are on). The previous REPL state is preserved and resumes if RLM is switched back on."
