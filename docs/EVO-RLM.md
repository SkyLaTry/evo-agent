# EVO RLM — design

## Finding: OpenCode already has the RLM core

OpenCode's Code Mode is a recursive-language-model runtime in everything but
name:

- **Programmatic tool use:** the model writes JavaScript in a confined
  interpreter (`packages/codemode`, built on psychoscript) and calls tools as
  functions via `tools.*`. No direct fs/network/process access — only host
  tools.
- **Persistent REPL:** with `codemode_repl`, top-level declarations persist
  across `execute` calls within a session, are persisted to SQLite
  (`codemode_repl_session` / `codemode_repl_blob`), warm interpreters are
  kept in memory (max 64, idle TTL 30 min), and cold bindings are lazily
  unloaded. After compaction the model is told the REPL may be empty
  (`EMPTY_NOTICE` in `packages/core/src/codemode/repl.ts`).
- **Recursive subagents:** with `codemode_agents`, scripts call `agent()` /
  `agent.start()` to spawn child sessions and `llm()` for single model calls,
  with optional JSON-schema-checked results. Children are durable and resume
  across restarts.
- **Full mode:** with `full_codemode`, scripts get `path`/`Bun` globals,
  `timeout` and `background` job promotion.

What OpenCode does **not** have: RLM as a named, per-session mode; a Python
kernel; heartbeats/goals; self-refinement (`/refine`).

## EVO approach: toggle, don't fork the runtime

EVO does not port Prime/EVO's Python kernel. It exposes the existing
Code Mode modes as a per-session, user-visible mode:

1. TUI `/rlm` (in `packages/tui/src/component/prompt/index.tsx`, Keymap
   layer next to `session.cd`) merges `evo.rlm: boolean` into the session
   metadata via `session.update`.
2. `packages/core/src/session/context.ts` (`SessionContext.select`) reads
   `session.metadata["evo.rlm"]` and forces `full` + `repl` (+ `agents`
   when the agents implementation is loaded) for that session.
3. Default sessions are untouched: flag-driven behaviour, exactly upstream.

Metadata is replaced wholesale by `session.update`, so the client merges
the existing metadata first — the toggle never drops other keys (including
the server-owned cwd annotation).

## Job promotion under RLM (done)

`packages/core/src/codemode/job.ts` takes an optional `isRlmSession`
predicate, wired in `packages/core/src/session/execution.ts` from the
session store. An RLM session gets background-job promotion
(timeout/background) and REPL background marking without the global
`full_codemode` / `codemode_repl` flags. Verified with a throwaway
`bun test` harness (flag off): RLM script promotes to a background job,
non-RLM script runs directly.

## agent() for RLM-only sessions (done)

The `codemode-agents` plugin used to early-return unless the global
`codemode_agents` flag was on, so `agentRunner.current` stayed undefined
and RLM sessions could never use `agent()`/`llm()`. The flag gate was moved
out of plugin registration into the per-session decision in
`SessionContext.select` (flag OR `evo.rlm`). The plugin now always
registers the implementation; `OUTPUT_TOOL` hooks stay scoped to structured
children and the advanced-patterns skill remains flag-gated so flag-off
(non-RLM) prompt surfaces stay upstream-exact.

## Subagent depth

`/rlm depth [0-10|default]` stores `evo.rlm.depth` in the session metadata.
`SubagentDepth.reached` prefers it over `experimental.subagent_depth`, with a
hard ceiling of 10, and children inherit metadata so the limit covers the
subtree. `/rlm depth` shows the current value; `default` clears it. The depth
is a subtree cap in its own right: toggling RLM off does not clear it.

## Audit against the paper (2026-12-25)

RLM (Zhang, Kraska & Khattab, arXiv:2512.24601) is not "variables survive
across calls". It is an inference scaffold where the LLM treats the prompt
as part of an external environment: the prompt is loaded as a variable in a
persistent REPL, the root model peeks into and decomposes it programmatically,
and invokes itself recursively (`llm()`/`agent()`) over snippets, aggregating
results back in the REPL — unbounded input/output and Ω(|P|) or Ω(|P|²)
semantic work without ever re-stuffing the prompt into context. The paper's
gains (median +26% vs compaction, +130% vs CodeAct with sub-calls on GPT-5)
come from that decomposition discipline, not from persistence alone; a
post-trained RLM-Qwen3-8B adds a further +28.3% over the base model.

Against that, EVO had the runtime (persistent durable REPL, `agent()` /
`llm()`, depth caps) but two gaps:

- **No recursive guidance.** RLM sessions got the same generic Code Mode
  guide as flag sessions; nothing taught the load → slice → recurse →
  aggregate pattern. Fixed: `packages/core/src/instructions/rlm.ts`
  (`evo/rlm` source, always present so off emits a `removed` delta)
  injects it only while `evo.rlm` is on. `packages/core/test/instructions/rlm.test.ts`
  covers the on/off/on round-trip.
- **No prompt-as-environment seeding.** The user prompt is not auto-loaded
  into a REPL variable server-side. The guidance instructs the model to load
  large files/corpora into REPL variables once via tools and work from
  slices thereafter — the pattern the runtime supports — but a prompt
  larger than the context window is still not handled (see below).

## Toggle semantics (audited 2026-12-25)

- **Per-request decision, captured per step.** `SessionContext.select`
  reads `evo.rlm` from the store on every request; an `execute` already
  running finishes under the mode it started with, and the next step
  re-selects. Toggling mid-run is safe.
- **REPL state survives off → on.** The REPL `modeKey` depends only on
  `agents`, not on the RLM flag, and interpreter state is persisted to
  SQLite; turning RLM off merely stops passing `repl` to `execute`, and
  turning it back on resumes the same state. After compaction the existing
  `EMPTY_NOTICE` tells the model the REPL may be empty.
- **Children keep their spawn-time mode.** Spawn paths spread the parent's
  metadata, so a child spawned while RLM is on stays RLM even if the parent
  toggles off afterwards.
- **Fresh metadata on toggle.** `session.update` replaces metadata
  wholesale, so all three toggle surfaces (sidebar click, footer chip,
  `/rlm`) fetch the session fresh before merging — a stale client snapshot
  must never drop keys (RLM + per-agent model stamps) written meanwhile.
- **Surfaces.** Sidebar block shows `ON · Code Mode REPL` / `OFF · /rlm`
  (caps, bold state word, no wrapping); the footer chip shows `RLM ON`
  only while on; `/rlm` toasts read `RLM ON: persistent Code Mode REPL for
  this session` / `RLM OFF: standard per-call Code Mode`. A failed fresh
  fetch aborts the toggle rather than merging into a stale snapshot.

## What is deliberately not done

- **No Python kernel.** The psychoscript VM is already a confined, durable
  REPL; a second kernel would duplicate state, compaction and recovery.
- **No global flag changes.** RLM must not flip `full_codemode` /
  `codemode_repl` for other sessions.
- **No heartbeats/goals/refine.** These need daemon/loop support OpenCode
  does not have; they are later-phase candidates, evaluated against
  OpenCode's session inbox / scheduling seams, not copied from Prime.
- **No server-side prompt seeding.** The prompt is not auto-loaded as a
  REPL variable, so inputs beyond the context window are not yet handled;
  the `evo/rlm` guidance loads large inputs into the REPL via tools
  instead. No post-training: EVO relies on the scaffold plus guidance,
  not on a model trained around RLM.

## Verification

- Typecheck `packages/core` and `packages/tui`.
- `bun test test/instructions/rlm.test.ts` (core) and
  `bun test test/cli/tui/sidebar-rlm.test.tsx test/cli/tui/rlm-depth.test.tsx` (tui).
- Run the TUI, create a session, `/rlm` → toast "RLM ON: persistent Code
  Mode REPL for this session"; `/rlm off` → "RLM OFF: standard per-call
  Code Mode". Confirm `evo.rlm` in the session via
  `session.update` round-trip and that other metadata keys survive.
- In an RLM session, `execute` a script defining a variable, then a second
  `execute` reading it — persistence proves the REPL override.

## Live verification (2026-12-23)

Headless `run` against the background server, session
`ses_d5fedf58fffe7kejVHKKZef3u3`, `evo.rlm` set via
`PATCH /api/session/:id` (HTTP 204, confirmed in `opencode-local.db`):

1. `var evoTest = 42; return evoTest` → `42` (a prior bare-assignment
   attempt failed with `ReferenceError: Unknown identifier 'evoTest'`,
   confirming a fresh interpreter until declared).
2. `return evoTest + 1` (no redefinition) → `43`. REPL persistence
   across turns proven; one `codemode_repl_session` row for the session.
3. `return await agent("What is 17 + 25? Reply with only the number.")` →
   `42`, with a child session (`ses_d5feb4775ffeYCE8FzXelYZO4I`) spawned
   under the parent and `agent` recorded in the execute call's metadata.

The `/rlm` TUI command itself was exercised in a PTY smoke test
(autocomplete entry verified); the metadata round-trip above is the same
`session.update` call the command makes.

## Regression review (2026-12-23, snapshot)

Re-verified 2026-12-30 against the current build: the wiring was audited
end-to-end and every claim above holds — all three toggle surfaces fetch
fresh before merging and abort on a failed fetch, `SessionContext.select`
re-selects per request, the REPL `modeKey` depends only on `agents` (state
survives off→on), `EMPTY_NOTICE` fires only when the persisted state is
actually empty, and the subagent TTL (5 min) is wired from `mode.subagent`
through the warm-entry cache. 274 contract tests green: the codemode suite
(264 incl. job/e2e/execute-options), codemode + RLM instructions (8), and
the TUI RLM surfaces (2). Core typecheck 0.

This snapshot predates later work: subagent depth, subagent
model precedence and the harness store now also touch core session files.
The live verification below is from 2026-12-23; re-verify before relying on
it for current builds.

- **Non-RLM sessions are unchanged by construction.** With no `evo.rlm`
  metadata, every RLM condition collapses to the upstream expression:
  `fullCodeMode || false`, `agentsFlag || false`, `replFlag || false`, and
  job promotion returns the direct execute when `full_codemode` is off.
- **Subagents and Build mode:** 355 core tests pass across the codemode,
  job, session-context and subagent suites; the TUI prompt/session suites
  (390 tests) also pass.
- **RLM still does something useful:** live verification above proved REPL
  persistence across turns (42 → 43) and a real `agent()` child session. The
  mode only changes the session when the model/tool policy supports Code
  Mode; `Tool.codeModeAvailable(policy)` still gates it.
