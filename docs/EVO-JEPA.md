# EVO JEPA — latent world-model policy bridge

JEPA (Joint Embedding Predictive Architecture) predicts the future in
latent/embedding space rather than pixels, so a planner can reason about
actions before acting. The reference system is V-JEPA 2 (Assran et al.,
Meta, arXiv:2506.09985): pre-trained on 1M+ hours of video, then an
action-conditioned world model (V-JEPA 2-AC) post-trained on <62 hours of
unlabeled robot video, deployed zero-shot on Franka arms for pick-and-place
by planning toward image goals. JEPA models are world models, not reflex
controllers — EVO's bridge supplies the sense → predict → act loop
around a local policy model.

## What EVO ships

A sidebar plugin (`evo.sidebar.jepa`, below RLM) plus a submenu
(`packages/tui/src/component/dialog-jepa.tsx`). It is a **parallel
attached sidecar to a normal session — never an agent or subagent**:

- Activation stamps `evo.jepa` on the active session and creates one
  independent session (no `parentID`, title "JEPA sidecar", metadata
  `evo.jepa.attached`) holding the bounded action log. The normal agent
  runs untouched; the JEPA sensing/prediction loop is an independent
  interval in the sidebar plugin, and REAL dispatch is serialized one
  actuator write at a time. The loop runs only while its session is open
  in the TUI — it is not a server-side service.
- The two work together through a goal and a notice, the way V-JEPA 2-AC
  plans toward a goal: the JEPA menu's **Goal…** stamps `evo.jepa.goal`
  on the session; the policy prompt plans toward it, and the
  `evo/jepa` instruction source injects mode, goal and the recent
  predictions into the normal agent's prompt, so the agent can reason
  about hardware state without JEPA becoming an agent or subagent.
  The agent steers JEPA through the `jepa` tool (status / enable /
  disable / goal / mode off|test); REAL is the one mode the tool cannot
  set — only the user confirms it in /jepa.
- Modes: **OFF** (default), **TEST** (predict and log only — never touches
  hardware), **REAL** (validated actions dispatched to enabled actuators,
  behind a confirmation and safety gates: a local provider/model must be
  configured and at least one actuator enabled). Clicking the sidebar
  mode line cycles OFF → TEST → REAL → OFF; REAL is confirmed in the menu.
- Devices are discovered from the host's dev/sysfs trees (GPIO pins,
  serial, I2C buses, USB, cameras, input devices) — `jepa-discover.ts`.
  Tick/untick enablement in the submenu persists in the central config
  `jepa.devices` record. Positions are shown only when the host reports
  them (none of these sources do), never invented.
- Policy runs **locally only**: provider/model selection is filtered to
  local providers (`isLocalProvider`); requests go to loopback
  OpenAI-compatible endpoints only. The model returns one action as JSON
  (`{action, deviceID, value?, confidence?, reason?}`), validated against
  enabled actuators before anything runs. REAL additionally requires an
  explicit `0`/`1` value for GPIO (and an explicit value for serial/i2c)
  and rejects any action that *states* a confidence below 0.5; an action
  stating no confidence is not gated on confidence.
  Without a configured model,
  TEST uses a clearly labelled heuristic fallback; REAL stays blocked.
  The only dispatch adapter today is GPIO `value` writes; other device
  kinds are validated and reported as "no adapter" rather than guessed.
- **Providers.** The picker leads with **YSR** (`yodia-smart-router`,
  `127.0.0.1:18765/v1`) — the preferred default — then **llama.cpp
  (dedicated JEPA server)**, then any other discovered local provider
  (Ollama, LM Studio, vLLM, loopback). YSR's engine is exclusive: serving
  JEPA from it reloads the agent's model, so the dedicated server exists
  for true parallelism.
- **Models…** lists five curated small policy GGUFs (Qwen3-0.6B Q8,
  Llama-3.2-1B/3B Q4_K_M, Qwen2.5-1.5B Q4_K_M, Phi-3-mini Q4_K_M) with
  exact HF sizes and a live runnability verdict computed from this
  machine's free VRAM and available RAM. Selecting a missing one downloads
  it with in-TUI progress (bytes, %, speed, ETA) into
  `~/.local/share/evo/jepa/`; selecting a downloaded one makes it the
  policy model.
- **Dedicated server.** With provider `llamacpp`, EVO spawns one
  llama-server (YSR's managed CUDA build first, else PATH) on port
  18791–18800 for the downloaded GGUF: `-ngl 99` when free VRAM fits
  weights + KV/scratch, else `-ngl 0` with mmap'd weights paged through
  RAM — the Magnitude-style RAM offload, decided from live memory, never
  hardcoded. It dies with the TUI and is stopped when JEPA goes OFF, so
  its memory comes back.
- JEPA world-model checkpoints (V-JEPA 2) are research weights, not chat
  endpoints — the bridge expects an endpoint returning action JSON.

## Limits, honestly

- No JEPA checkpoint runtime ships with EVO: a V-JEPA 2 checkpoint
  would need a local server exposing the action-JSON contract above.
  Until then, "JEPA" here means the world-model policy loop and device
  discovery, with a chat model (or the TEST heuristic) as policy.
- Per-source adapters (`jepa-adapters.ts`), honest about what exists:
  - **gpio**: sysfs `value` read/write; REAL writes are read back and
    verified before being marked applied.
  - **input (evdev)**: non-blocking `input_event` parse (type/code/value).
  - **serial (ttyUSB/ttyACM)**: raw non-blocking read and write over the
    char device; baud/line settings come from the system (stty etc.), not
    from EVO.
  - **i2c**: delegated to i2c-tools (`i2cget`/`i2cset`) when installed;
    bus and address come from `/sys/bus/i2c/devices`, never guessed. The
    register command is unknown, so reads default to `0x00`.
  - **camera / usb**: discovered and enableable, but no adapter — a
    generic read/write would be a guess, so they report "no adapter"
    rather than faking a value.
- Positions are shown only when the host reports them; none of these
  sources do, so position stays absent rather than invented.
- Feedback: policy failures surface in the action log (throttled to one
  per 30 s) instead of silent ticks; REAL records readback verification;
  the last 8 sensor summaries ride in the policy prompt as history.
- Agent control: the `jepa` tool (status / enable / disable / goal /
  mode off-test) lets the normal agent tick devices and set the goal
  live; device ticks go through the central-config patch path and the
  sidebar picks them up on its next poll. Mode REAL is refused by the
  tool — only the user confirms it in /jepa.
- Lifecycle: the dedicated llama-server spawns on the first policy call
  that needs it, is killed when JEPA goes OFF, and is killed on TUI exit
  including SIGINT/SIGTERM/SIGHUP, so it never orphans its VRAM/RAM.
- The loop is TUI-local and dies with the process; the attached session
  preserves the log across restarts.

## Verification

- `bun test test/jepa-policy.test.ts` — policy parsing, validation,
  REAL value/confidence gates, heuristic gating, local base URLs.
- `bun test test/cli/tui/sidebar-jepa.test.tsx` — section renders below
  RLM, OFF by default.
- `bun test test/instructions/jepa.test.ts` (packages/core) — agent
  visibility: off/absent renders nothing, on renders mode/goal/log.
- Typecheck `packages/schema`, `packages/core` and `packages/tui`
  (Bun 1.4.4).
