# EVO (Yodia's default agent engine — read this first)

This is **EVO**, Yodia's default agent engine: a fork of OpenCode (`dev` @
`262817d`), packaged Apache-2.0 with the upstream MIT notice retained
(`LICENSE`, `LICENSES-MIT-OpenCode.txt`, `NOTICE.md`). Charter: `EVO.md`;
RLM design: `docs/EVO-RLM.md`. Work branch: `main`. Certain experimental
features are deliberately absent from this fork. Push and release follow the Yodia engine
flow (Yodia `docs/LICENSE-ARCHITECTURE.md`); pushed-repo commit identity is
`Skylatry <support@yodia.org>`.

- Default behaviour is exactly upstream OpenCode, except EVO visual branding
  (logo whose EVO wordmark stays brand orange in every theme,
  `evo` default theme in main/mini TUI, first-run splash; no getting-started
  sidebar widget — owner preference 2026-12-28, first-run guidance lives in the
  splash + a first-launch local-model gate (no local models on the machine →
  free-online showcase / fully-local ladder — curated Bonsai, Muse Glimmer and
  Qwen4 from their original creators' public HF repos, pinned by exact size
  and LFS sha256, with live hardware runnability badges and GB sizes,
  streaming sha256-verified downloads into the YSR store that its catalog scan
  auto-registers, then select + engine warm-up — or a plain-language
  online-vs-local explainer; the gate's local view also opens the picker's
  Hugging Face search; `evo-models-gate` storage, skipped when models
  exist or `onboarding: false`) + the five-step onboarding flow and
  `session-empty.test.tsx` guards the absence; onboarding is skipped only when an integration is **explicitly
  connected** — auto-discovered models (a running Yodia Smart Router, LM
  Studio/Ollama peers) or the built-in free models never skip it (2027-01-01
  fix, found via Windows end-user testing); `opencode` remains selectable). Add opt-ins (e.g. per-session `/rlm`); do not change non-visual
  defaults. Do not rename `@opencode/*` packages or `opencode`
  integration IDs — user-visible branding only.
- Keep MIT `LICENSE` verbatim; fork attribution lives in `NOTICE-EVO.md`.
- Installed command: `evo`, two distribution paths with one layout
  (`~/.local/lib/evo/bin/evo` + `~/.local/bin/evo` link; Windows:
  `%USERPROFILE%\.local\…`): (1) **standalone release binaries** —
  `script/installers/install.ps1` / `install.sh` (checksum-verified
  one-liners, `irm …/releases/latest/download/install.ps1 | iex` /
  `curl …/install.sh | bash`); `.github/workflows/release-binaries.yml`
  cross-compiles all six targets (win/linux/darwin × x64/arm64) and attaches
  binaries + `SHA256SUMS` + installers + `latest.json` to each release
  `(windows-x64 run-verified under Wine 2027-01-01); (1b) **full stack** —
  `script/installers/install-fullstack.ps1` / `install-fullstack.sh` (one
  command: EVO + the `ysr` binary from yodia-smart-router releases +
  GPU-matched engine via `ysr engine update` + autostart/detached start +
  health check; run-verified 2027-01-01, E2E on both platforms); (2) **source build** via
  `bun run script/install-evo.ts` — the path the Yodia app's EVO update runs.
  Both use the `evo` XDG namespace and channel (own config, database,
  service, TUI state) and never touch the installed `opencode`; migrating
  providers is a one-time copy into `~/.config/evo`. The built-in
  `evo upgrade` and the TUI update notice are EVO-aware: they check the
  `SkyLaTry/evo-agent` release `latest.json` (`EVO_RELEASE_REPO` overrides
  the repo); the `evo` update method replaces the running standalone binary
  (channel `evo`, basename `evo[.exe]`, not a source run) with the platform
  release asset verified against `SHA256SUMS` (Windows: RetainedImage
  delete+replace). The notice shows once per version; `/update` opens the
  update dialog (install/skip); after install the epilogue points at starting
  the new version. Source/dev runs and local-channel builds skip checks.
  Release integrity: every release carries `SHA256SUMS` (installers verify
  it); `release-binaries.yml` also attaches GitHub build-provenance
  attestations (releases built after 2027-01-01); `sign-assets.yml` (manual
  dispatch per tag) adds Sigstore keyless signatures over the manifest +
  installers + source tarball — verification commands and the SmartScreen
  reality (Authenticode needs a purchased cert — owner decision):
  `docs/EVO-SIGNING.md`.
- Shell and PTY commands get EVO identity markers only: `EVO=1`,
  `AI_AGENT=evo` (forced, even from a parent shell that set another agent),
  `EVO_SESSION_ID`, and `EVO_TERMINAL=1` — set in
  `packages/core/src/tool/plugin/shell.ts`, `shell.ts` and `pty.ts`; legacy
  `OPENCODE`/`OPENCODE_SESSION_ID`/`OPENCODE_TERMINAL` inherited from a
  parent shell are deleted, never left alongside. The
  other `OPENCODE_*` build/config names, `@opencode/*` packages and
  `opencode` integration IDs stay upstream on purpose: upstream provider
  gates (OpenCode Zen/Go), plugin compatibility and the build defines
  (`OPENCODE_VERSION`/`OPENCODE_CHANNEL`, already carrying `evo`) depend
  on them. Do not reintroduce `OPENCODE`/`OPENCODE_SESSION_ID`/
  `OPENCODE_TERMINAL` shell markers.
- Keep outbound traffic auditable: no telemetry, analytics or trace upload to
  OpenCode. `docs/EVO-NETWORK.md` is the inventory; provider, catalog and
  opt-in OTLP traffic are distinct from telemetry.
- Frontend-first: TUI/branding/layout before backend. Backend changes are the
  minimum needed for a frontend feature (Phase 1: the `evo.rlm` session
  metadata override in `packages/core/src/session/context.ts`).
- Sounds and voice synthesis are TUI-local: the `celebrate` tool publishes
  `tui.command.execute`, and TTS (`/voice`, Edge/ElevenLabs/Voicebox) runs in
  the TUI. Attention sounds (`attention.sound`) and the celebration sound
  (`attention.celebration`) are **on by default** (owner request 2027-01-01;
  resolve defaults in `config/index.tsx`, disable in Settings → attention);
  OS notifications (`attention.notifications`) and voice stay opt-in. Their `cli.json` settings are also read by the server (celebrate,
  subagent-model preference, harness auto-refine) — do not assume they are
  TUI-only files (`docs/EVO-VOICE.md`).
- Model-selection rows show each model's maximum context window as
  `<n> ctx` in the row's trailing slot on every surface (`/models` connected
  and free lists, paste-discovered models, and the mini model panel),
  including grouped, favorite/recent and search rows, alongside free,
  favorite and current markers.
- Model picker Hugging Face search (`/models` → `f3`, plus the first-launch
  gate's local view → "Browse all Hugging Face models…"): any free GGUF model
  from HF, listed with creator/repo, download count, exact size and a live
  runnability badge (`packages/tui/src/util/huggingface.ts` +
  `component/dialog-hf-search.tsx`). Only complete, LFS-backed `.gguf`
  families are offered — split families group their parts (YSR registers a
  family by its first part; an incomplete family can never load) and download
  together. Download safety (`isTrustedModelUrl` + `partStem` in
  `util/local-models.ts`, enforced on every download path incl. the JEPA
  sidebar): HTTPS + Hugging Face-owned domains only (`huggingface.co` and
  `hf.co`, incl. subdomains — HF resolve URLs redirect to their LFS/Xet CDNs,
  and the redirect target is re-checked), `.gguf` only, destination =
  basename sanitized to `[A-Za-z0-9._-]` (a repo path can never steer a write
  outside the models directory), exact byte count and the file's LFS sha256
  verified before the rename lands; cancelled or failed downloads never leave
  a usable file.
- A config provider lists only its pinned models until it declares `discovery`
  (the `magnitude` provider carries `{"format": "openrouter"}` for Magnitude's
  OpenRouter-shaped list): discovery then tracks the backend's list, so every
  served model appears without pinning. Gateway-list display names are kept for
  models the catalog does not know, and a wire model a config pin already
  aliases (pin key ≠ pin `modelID`) is never listed twice — the pin owns the
  row (`packages/core/src/plugin/provider/discovery.ts`).
- Local/self-hosted OpenAI-Chat endpoints render the model's embedded chat
  template server-side, and templates are history-size sensitive: tool
  results there also carry `name` (see `detectToolMessageName` in
  `packages/ai/src/protocols/openai-chat.ts`, mirrored in `packages/ai-rs`),
  while public hosted endpoints keep the upstream wire shape. A template
  step-limit rejection from any endpoint classifies as context overflow, so
  the session compacts and retries instead of failing the turn. Repeated
  nonfinite sampling distributions (local engines emitting NaN/Inf logits)
  retry twice first, then compact once on the same path; while a retry
  backs off, the session tab shows ⚠ in warning instead of the working
  spinner, matching Activity's retry line; a session that finished
  successfully with its queue drained shows a green ✓ instead; an unviewed
  completed session shows its name in green (an unviewed failure in red),
  while viewed, running, or attention-needed names keep the muted
  foreground. While TTS
  reads a session's reply aloud the tab's leading indicator shows 🔊
  (engine active-voice count drives it; `docs/EVO-VOICE.md`). Voice mode
  (`voice.mode` in `cli.json`, `/voice mode full|short`) picks what is read:
  `full` (default) reads the final reply on success; `short` reads a
  one-to-three-sentence spoken summary the agent calls through the `speak`
  tool as the last step before the long reply, so it plays while the reply is
  still being composed — the full reply still appears. The composer footer
  carries the same 🔊 glyph for its session. The app language (`language` in
  `cli.json`, EN default or GER) switches from the clickable EN/GER indicator
  in the bottom-left corner of the empty/new-session screen (the home
  footer, not the composer), from `/language [en|ger]`, from **F7**
  (`app.language.toggle` — bound on the command in the global command layer,
  so it fires in every keymap mode including inside open dialogs), or from
  the App language setting, and applies to the whole app from that point on;
  the config store is reactive, so an open dialog re-renders in the new
  language immediately (verified live in both trees). The first-launch
  onboarding flow, the model gate, the HF search and the modal chrome are
  fully translated (EN+GER, completeness-tested); the
  shared `packages/tui/src/i18n.ts` catalog (via `t(language, key, params?)`)
  drives every TUI surface — all dialogs, keymap/hotkey and palette titles,
  toasts, help panels, the home tagline, the composer placeholder and the
  `/language` command — and `dialog-config.tsx` carries the German title,
  category, description, label and search-text mapping for every Settings
  entry. Excluded by design: brand proper nouns, model-facing prompts,
  dynamic data values (model ids, paths) and dev-only fixtures; the
  completeness guard is `test/i18n-completeness.test.ts`. The `/voices`
  picker searches by voice name,
  id, detail, language and provider, so "German" finds the de-* Edge voices.
  Switching language snapshots the active TTS provider and voice into
  `voice.by_language` for the old language (YODIA-style) and restores (or,
  on first visit, seeds) the target language's remembered provider and
  voice — a foreign Voicebox profile / ElevenLabs voice id is cleared while
  the engine stays — so each language keeps the voice setup it had before.
- Inner compass: `packages/core/src/instructions/safety.ts` is an always-on
  instruction source (`evo/safety`) wired into every session in
  `packages/core/src/session/context.ts`, ahead of the per-session sources. It
  carries the distilled YODIA Compass (compassSafety.ts / compassEthos.ts):
  the eight laws (Asimov 1–3, truthfulness & non-deception, user autonomy with
  informed consent, least-destructive means, refusal of unlawful catastrophic
  misuse including EU AI Act–class prohibited aims, human oversight under
  uncertainty), the three Asimov Rules of Robotics, never-help-with-crime /
  never-harm guidance, and mental-health-crisis response like a friend.
  YODIA's turn-gated scoring/inject machinery (keyword short note, ≥40 decide,
  ≥90 hard stop, absolute deny, `last_inject` delivery) is not ported — the
  source hands the model the laws themselves, quietly, so a normal turn carries
  no scaffolding dump. The `evo/jepa` source additionally binds the JEPA loop
  to Asimov's Rules. Changes here affect every session's prompt; keep the
  text tight.
- The sidebar pet (`evo.sidebar.pet`, `pet.enabled` in TUI config, default
  on) is the welcome-panel pet from the author's YODIA TUI
  (`yodia_old_dev/yodia/src/tui/components/session-welcome-panel.ts`),
  ported with its breathing shade, dwell/move/mirror idle
  loop and busy wobble. `/pet-colour` (or `pet.colour` in TUI config)
  applies the original's preset tints, searched by name or hex. It renders
  only when the terminal is tall enough (sidebar `PET_MIN_HEIGHT` 33 = footer
  area plus a usable scroll viewport; the home-footer pet uses
  `HOME_PET_MIN_HEIGHT` 22 — no viewport to protect there, the home layout's
  flexGrow spacers absorb its rows) and reacts to
  idle/working/waiting session state, plus a speaking state while TTS reads
  that session's reply aloud (soft chatter-bob, steady 🔊 emote, `speaking…`
  line; session truth still outranks it); its heading is a bare rule, and the idle
  status line greets on session open: fade in, glow and breathe in the pet's
  tint for ~1s, then settle on the readable muted tone (fading to the
  background left the idle line barely visible, owner report) — the row stays
  reserved so the pet never shifts down, and the same row carries the
  `working on it` / `needs you` lines (and `sleeping…` at night). An emote
  row above the art shows Tamagotchi-style bubbles (♪/♥ idle, `?` waiting,
  `z` asleep, steady 🔊 speaking), hashed per period so they vary. Working occasionally breaks
  its sway into side-to-side walk episodes (hashed windows, one round trip
  per period); the two ear rows trail opposite the walk direction, and a
  waiting pet twitches its ears now and then. An idle pet sleeps across
  local hours 23–07 (closed eyes, slow shallow breath, still). The art is
  normalized to one
  content-centered canvas in both facings (hand-authored rows were ragged
  and ~2.5 columns right of center, and the canvas carries `IDLE_RANGE + 1`
  columns of air per side — the +1 absorbs the ear trail at turnarounds so
  ears never clip); idle movement is a ±IDLE_RANGE column patrol — turn
  first, then glide on a smoothstep between dwells, with a walk-synced bob
  and feet stride, a rare hop, and a blink. The displayed offset eases
  toward its target so state changes glide instead of teleporting. Working
  sways wider and faster, waiting stays calm and barely moves. The same
  plugin claims the
  `home.footer` slot, so the empty session screen (Home) shows the pet at
  the bottom below the prompt; there it stays idle (no session) behind the
  same height gate.
- `/timer 5m|60s|1h instruction` counts down and then admits the instruction
  into the session that was active when it started: that session keeps
  receiving its timer as long as the client knows it, even after the user
  navigates away (eviction keeps session info; only a deleted session falls
  through). A timer started from the home composer (no session yet) routes to
  the session being viewed when it fires, then to a running session, and only
  rings when none is. Timers also list in the queued-prompts dialog with a
  live countdown and stop via the same delete/undo keys; the
  `evo.sidebar.timer` rail section shows a coloured `[t-:hh:mm]` /
  `[t-:mm:ss]` row per timer beside the pet, each with clickable `[edit]`
  (reschedules the countdown) and `[stop]` buttons; it renders nothing at all
  while no timer runs. Timers live in TUI memory and die with the process.
- Concurrency: EVO adds no cross-session queue — sessions issue requests
  concurrently, so online providers and models always run in parallel, while
  same-model local sessions queue exactly as the local backend does (ollama
  serializes by default; vllm, llama.cpp and LM Studio follow their own
  parallel configuration), i.e. queued-after-another unless the user's system
  is configured to allow parallel. Request `timeout` has
  no default; `headerTimeout`/`chunkTimeout` default per family (header 5
  min, 10 for gemini/deepseek; chunk 15 min)
  and are tunable per provider — a local queue deeper than `headerTimeout`
  needs `headerTimeout: false` or a larger value, and local provider settings
  merge with (never replace) user config. Configured context limits must match
  the backend's loaded context (LM Studio reports its own; overstating it
  buys repeated too-long compactions and multi-minute prefills), and local
  providers should set `headerTimeout: false` so model loads/swaps are never
  aborted client-side. The limits a model row shows are EVO's own config
  (`~/.config/evo/opencode.json`), not the provider app's setting. Provider
  context windows mirror back automatically through throttled checkpoints
  (`packages/core/src/session/limit-sync.ts`): the half-window crossing of an
  auto compaction check fetches the provider's `/models` catalog (matching the
  wire id or the entry's config-declared `modelID`), and a provider overflow
  rejection teaches the true limit from its message text — the only source
  that works for aliased model ids. One attempt per provider and model per ten
  minutes, fire-and-forget, writing only an existing `limit.context` override;
  config edits hot-reload into the running server (config watcher →
  model.updated), and opening `/models` re-syncs the catalog, so changed
  limits show without a restart. Context readouts measure against the currently
  selected model's window, not the producing step's, and reopening a session
  restores its durable model even when its agent is subagent-mode.
- Repetition watchdog: the step runner watches streamed reasoning/text
  lines and, when the recent window degenerates into repeats of one short
  line (≥8,000 streamed chars and ≥60 retained lines before evaluation;
  ≥20 repeats of a ≤80-char line in the last 80 retained lines, ≤30%
  unique, sustained across ≥1500 further chars, reset by any tool call;
  punctuation-only and overlong (>120-char) lines excluded, so legit
  repetitive work cannot trip it), aborts
  the step with
  `Session.RepetitionLoopError` — settled once as a failed step, never
  output-limit-continued into the same loop; the runner then compacts once
  (bounded per turn, respecting the auto-compact setting) and retries on
  the fresh context, since long near-cap contexts prime the degeneration.
  This bounds the observed local-model degeneration (65k tokens of
  “OK. I'll run it.” at ~466k-token context) to the first few thousand
  tokens plus one compacted retry instead of two full output caps.
- Prompt keys: `shift+enter` inserts a newline and `ctrl+enter` queues a
  message (`ctrl+j` / `alt+enter` also insert newlines). `F1` opens the hotkey
  menu (holding Ctrl five seconds does too where the terminal reports modifier
  events). Queued user prompts cap at 25 per session
  (`MAX_QUEUED_PER_SESSION` in `packages/core/src/session/inbox.ts`); steers
  and compaction controls are uncapped. Queued prompts are durable inbox
  rows broadcast over `session.inbox.*` events, so every TUI on the server
  shows and edits them identically.
- Right-clicking the composer opens a context menu
  (`packages/tui/src/component/prompt-context-menu.tsx`): **Paste from
  clipboard** (dispatches the existing `prompt.paste` command) and **Improve**
  (shown only with text). Improve sends the whole input through the
  stateless `experimental.generate.text` endpoint on the composer's current
  model and replaces the input with the result; while it runs the composer is
  locked (`improving` feeds `disabled`, so typing, deletion, paste and submit
  are blocked) and the footer shows an `improving…` indicator until the text
  is replaced or the request fails. While the session runs, Improve queues the
  refinement instead of competing with the run: entries live in the TUI-local
  registry `packages/tui/src/component/prompt/improve-queue.ts`, run at the
  next queued-delivery boundary or when the session goes idle, in list order,
  and list in the queued-prompts dialog (`improve · pending/done`). The
  queued-prompts dialog's rows carry yellow `[▲]`/`[▼]` chevron buttons (bold
  on hover) that reorder the queue: queued-prompt moves go through the
  experimental `session.inbox.reorder` endpoint (core swaps `enqueued_seq`, so
  the delivery order changes at once; `session.inbox.reordered` keeps clients
  in sync), improve entries reorder locally. Undoing a done improve entry
  restores the pre-improve composer text the same way undoing a queued message
  does (`docs/EVO-SESSION-INBOX.md`).
- Subagent model precedence: explicit call model, session `evo.subagent`
  metadata, global `subagent.model`, the agent's model, then the parent's. Unset must
  keep the default behaviour (`docs/EVO-SUBAGENTS.md`).
- Per-agent model selection is durable per session: every `switchModel`
  stamps the pick into session metadata `evo.agentModels` under the
  session's current agent (projector, in the event transaction — no
  protocol change), session creation stamps its initial model the same
  way, and the TUI restores each agent's own pick from it after a restart. `session.model` remains the single durable model (the
  current agent's) and is the only value subagent inheritance reads, so
  per-agent picks never leak into child sessions.
- `/sources` (alias `/source`; arguments `on`/`off`) toggles the per-session
  end-of-turn Sources rows: the toggle stamps `evo.sources` in the session
  metadata (false hides them) and `createSessionRows` drops `turn-sources`
  rows while it is false. Absent key means shown — the upstream default.
- Mid-run model switching reaches a session from its **next step**, never
  interrupting the step already streaming (the runner resolves the session's
  model per step): the composer commits every pick immediately
  (commit-on-select — idle picks no longer wait for the next submit, so wakes
  outside the composer run on the picked model).
- Machine-installed agent harnesses (Claude Code, OpenClaw, Hermes, Agent Zero)
  become opt-in subagents: the schema registry (`agent-harness.ts`) owns the
  known contracts, the core plugin discovers them (PATH + config dirs) and the
  central config `harnesses` record opts each one in (boolean, or
  `{ enabled, name?, prompt?, url?, apiKey? }`); `/harnesses` toggles it live, and `/agents`
  manages it in sections — **Available** (build, plan, activated agents),
  **Disabled** (deactivated, shown only while any exist), **Discovered**
  (installed, unactivated). Enabled harnesses run through a loopback
  OpenAI-compatible bridge (one invocation per harness at a time) that spawns
  the harness CLI headlessly and registers an `harness-<id>` provider + agent
  (mode `subagent` for @-mentions and the subagent tool; once the harness is
  enabled the agent joins the /agents switcher and the Shift+Tab / badge
  cycle as switchable — discovered-but-unenabled harnesses never register,
  built-in subagent agents stay unswitchable); a harness's own errors
  surface verbatim, and a contract is recorded only once verified on a real
  machine. Service-shaped harnesses (Agent Zero: Docker web UI on :5080) carry
  a `service` definition instead of a CLI contract; `/harnesses` probes Docker,
  asks before downloading the newest image, and can start/stop/update the
  container without removing its `a0_usr` volume. The harness plugin mirrors
  every available chat model under `harness-<id>/` and the subagent tool
  routes the selected session or subagent model through that mirror, so
  Agent Zero follows the normal model precedence rather than a hardcoded
  config model; the bridge pushes the mirror's `harnessModel` (provider,
  name, `apiBase`, `apiKey`, `kwargs`) into Agent Zero's model config
  before each message. A `chatModel`/`utilityModel` on the service harness
  in the config still provides the fallback chat model and the utility
  model. The bridge also fetches the API token from settings over a CSRF
  session. The bridge's `default` model registers picker-hidden
  (`status: deprecated`, the claude-agent precedent), so harnesses list as
  agents (@-mentions, subagent tool, `/agents`), never as `/models` choices,
  while the agent's model reference still resolves. Custom agents live in the
  central config `agents` record (F5 in `/agents`); built-in `build`/`plan`
  cannot be deleted, deactivated, or edited there (`docs/EVO-HARNESSES.md`).
- The footer usage popover closes via a priority keymap layer, never
  a raw keyboard hook: while a session runs the keymap consumes Escape for
  interrupt first, which would otherwise latch the popover open over the
  readout — and footer readout memos degrade to empty on bad data instead of
  latching the slot boundary. Hovering the footer readout shows tokens, live
  tok/s (a still-streaming step measured to the wall clock, ticking while
  hovered; tok/s sheds after tokens, before cache %, when width is tight),
  cache % and subagent spend; the debug Tokens overlay (`debug.turn_tokens`)
  shows the same live rate for the still-open turn. A live rate is a rolling
  2s window (`SessionTurn.createLiveRateTracker` sampled with
  `estimateLiveTokens`): provider usage is recorded only when a step ends,
  so in-flight tokens are estimated from streamed content (4 chars/token
  prose, 3.5 for tool-call JSON) and the window reads current speed instead
  of averaging since first token — which decays through pauses and dilutes
  a fast current step with earlier, slower steps in the same turn. Settled
  rates (`SessionTurn.tokensPerSecond`) are the recorded aggregate over the
  whole turn, for completed steps only. The rail's only tok/s readout is
  Activity's live tps beside "working", shown only while a step actually
  streams (ticking against the wall clock); the sidebar Context block
  deliberately shows no rate — a settled value there is old data posing as a
  live counter. Status indicators follow execution truth, not inbox state:
  Activity's line becomes the provider-retry countdown (⚠ Retrying in Xs ·
  attempt N, the same `session.retry.scheduled` source the transcript row
  renders) while a session backs off, and the rail's busy spinner tracks
  running executions only — queued prompts parked behind an interrupted
  session's silenced doorbell no longer spin it; an interrupt's `resume`
  still drains control-boundary work by design. On hover, the sidebar
  Context block and the footer context
  bar (when the sidebar is hidden) switch to the exact `current / max`
  meter from `liveContextUsage` — settled usage plus the in-flight step's
  estimated output, against the currently selected model's window; the
  mini footer's full form shows the same `current / max` via
  `formatContextUsage`.
- Free-limit Go upsell (`DialogGoUpsell`, single mount in the session route on
  `provider.free-limit` only; go-limit/go-access restore the prompt without it):
  the 24h throttle stamps only when the dialog actually opens — a suppressed
  hit (another dialog already open, prompt edited during the handoff) never
  burns the daily showing, in small or large terminal sizes alike.
- No Python kernel, no second REPL: RLM maps onto Code Mode (`execute` +
  persistent REPL + `agent()`). See `docs/EVO-RLM.md` for what is
  deliberately not ported.
- JEPA is a latent world-model policy bridge (`evo.sidebar.jepa`,
  sidebar below RLM; schema `packages/schema/src/jepa.ts`, docs
  `docs/EVO-JEPA.md`): a parallel attached sidecar session, never an
  agent or subagent. OFF/TEST/REAL modes (TEST predicts and logs only;
  REAL dispatches validated actions to enabled actuators behind a
  confirmation, requiring an explicit GPIO 0/1 value and rejecting any
  stated confidence below 0.5), devices discovered from the host's dev/sysfs trees and ticked in
  the central-config `jepa` record. Per-source adapters (`jepa-adapters.ts`)
  read/write gpio and serial char devices, read-only evdev input; i2c
  writes go through i2c-tools with bus/address from sysfs; camera and
  generic USB stay discovery-only ("no adapter") rather than guessed. The `jepa` tool lets
  the agent read status, tick devices and set the goal (never REAL). The agent sees JEPA through the
  `evo/jepa` instruction source (mode, goal, recent predictions); a
  session-metadata goal is stamped by the /jepa menu and fed to the
  policy prompt. The rail row stays visible as the re-enable entry point; off stops
  discovery, polling and the sensing loop entirely, and
  JEPA-on alone counts as sidebar content so an otherwise-empty session
  still shows the rail. Providers lead with YSR, then a dedicated EVO
  llama-server (`llamacpp`) for true parallelism, then other discovered
  local runtimes; **Models…** offers five curated GGUFs with exact sizes,
  live runnability verdicts and in-TUI download progress. No JEPA
  checkpoint runtime ships; V-JEPA 2 checkpoints are research weights,
  not chat endpoints.
- Email accounts live in the central config `email.accounts` record (schema
  `packages/schema/src/email.ts`; the normalize whitelist must list it or it is
  silently dropped; docs `docs/EVO-EMAIL.md`): each record carries user-controlled
  `capabilities` (read/write/trigger; safe defaults read-only), `allowances`
  (`sendAllowlist`, `maxPerDay` counted in KV per day) and `trigger` (target
  session/agent, folders, poll interval). The `email` tool (accounts/read/send/
  watch) enforces all of it server-side via typed errors and catchTags —
  an agent cannot be talked past a capability and can never change capabilities
  (config-only). The model never handles a credential: app passwords are typed
  into the masked `DialogPrompt secret` mode in `/email` and OAuth tokens come
  from the provider flows; the transport reads both from the credential store. The `/email` manager (`packages/tui/src/feature-plugins/system/
  email.tsx`) adds/removes accounts, toggles capabilities, tests connections
  and stores secrets through the `evo.email` RPC (core `plugin/email.ts`);
  account records are central config written in place (the config watcher
  hot-reloads them), secrets live in the credential store under integration
  `email:<key>`, never in the config. Trigger-enabled accounts are polled by one
  loop per process with **per-folder** UID watermarks + UIDVALIDITY tracking
  (KV-backed, resume across restarts, roll back when delivery fails); freshness
  is uid-based over a rolling 48 h window, so mail read in another client still
  triggers, and one aggregated steer per poll (max 50 lines) carries
  folder-tagged senders/subjects into the target session (`target.sessionID`
  direct, `target.agent` = newest session with that agent, skipped with a note
  when none); the tool, watcher and RPC stay out of confined workspace
  environments (the automations gate). Providers:
  gmail/hotmail/proton (Bridge)/generic; OAuth is provider-aware (core
  `email/oauth.ts`): hotmail uses Microsoft's device flow (/common, server-side
  polling), gmail uses Google's installed-app flow (PKCE S256 + loopback redirect
  — Google's token endpoint rejects a device grant), tokens in the credential
  store with flock'd refresh; proton has no OAuth at all (Bridge relay, plaintext
  loopback, `secure: false` default); accounts carry `clientId` and an optional
  `scope` override.
- `/goal` queueing: typing `/goal <objective>` while the session is running
  (or has queued prompts) asks run-now vs queue; queue sets `Goal.State.queued`
  and queue delivery on the kickoff (gold `[GOAL]` badge while pending, and
  listed in the queued dock/dialog like any queued prompt; the input badge
  stays hidden until activation and the pending transcript row is a compact
  one-liner, not the kickoff template).
  The goal dialog's `queue` action parks an active goal's pending
  continuations behind the queue, or admits a queued resume for a paused
  one; delivery of a `queuedGoal`-marked item clears the flag and activates
  the goal. Resume while queued cancels the parked items and steers, clear
  cancels all pending goal input (`packages/core/src/plugin/goal.ts`).
  Right-clicking a queued prompt — transcript row, queue dock, or queue
  dialog row — undoes it back into the composer (the dialog's ctrl+u undo);
  right-clicking a queued goal notice cancels its kickoff. Queued goal
  rows reorder with the queue (`projectReordered` includes goal synthetics).
- `/call` is a hands-free voice call (`packages/tui/src/context/call.tsx`,
  engine `packages/tui/src/call/engine.ts`, deps `packages/tui/src/call/deps.ts`,
  dialog `dialog-call.tsx`, docs `docs/EVO-CALL.md`): one TUI-wide call,
  wake-word gated via local whisper.cpp windows over an ffmpeg PCM capture pipe
  (Pulse/AVFoundation/DirectShow), transcript dropped in the composer and
  auto-sent after 3 s unless edited; no listening while a session run is active.
  The composer also carries a clickable 🎤 mic button at the bottom-right of
  the metadata row (`packages/tui/src/context/dictate.tsx`): one-time dictation
  on the same ffmpeg/Whisper path, recording until 8 s of silence (no
  length cap), rolling the growing audio through Whisper and inserting only
  the LocalAgreement-committed prefix at the cursor for editing — never
  auto-sent. When ffmpeg, whisper-cli, or the whisper model is missing,
  clicking the mic opens the Dictation setup page (the `CallStatus`
  dialog in dictation mode) with a clickable fix per failing check.
  Dictation needs ffmpeg, whisper-cli, and the `call.model` whisper file; no
  wake word is required. Whisper transcribes in the app language (`en`, or
  `de` under GER; `whisperLanguage` in `packages/tui/src/call/engine.ts`) and
  the model is language-aware (`defaultModelFile`: GER → multilingual
  `ggml-base.bin`, EN → `ggml-base.en.bin` — an `.en`-only model cannot take
  `-l de`), so GER dictates out of the box. Utterance/dictation buffers are
  VAD-trimmed before transcription (`trimToSpeech` — whisper hallucinates over
  silence tails); a no-speech buffer skips transcription. Windows dshow has no
  "default" device — an empty mic selection resolves to the first enumerated
  one (`resolveCaptureMicrophone`).
  Call state is in-memory only — off at every restart unless `call.persist`
  re-arms a readiness-checked start (armed once per TUI lifetime — a later
  config edit never silently restarts a stopped call). TTS reuses `voice.*`. No model or binary
  ships; the status check is click-only: `deps.ts` detects the OS and package
  manager (pacman/apt/dnf/zypper/apk/xbps, brew/port, scoop/winget/choco) and
  offers each missing dependency's exact install — privileged commands hand off
  to the user's terminal (EVO never elevates), whisper.cpp falls back to a
  source build when no package exists — and wake-word/mic rows plus Start call
  are clickable from the status view.
- `/refine` has EVO's continual-harness store: global
  `harness/harness_state.json` under the config dir, session-local
  `harness/<sessionID>.json` under the state dir, merged local-over-global as
  `local:<id>` and injected as the `evo/harness` instruction source. Writes go
  through the `evo.harness` RPC (propose → approval → apply/rollback with
  baseline conflict checks), never by editing the files from the TUI
  (`docs/EVO-REFINE.md`).
- Verify with `bun install` then `bun typecheck` in each touched package
  (`packages/core`, `packages/tui`, `packages/ai`, `packages/cli`,
  `packages/schema`) using the Bun 1.4.4+ toolchain first on `PATH` — a
  system Bun 1.3.x shadows it and reports `bun check` as missing.

The upstream OpenCode rules below apply unchanged.

---

- After changing the public Protocol or Server `HttpApi`, run `bun run generate` from `packages/client` (it also regenerates the Rust client's API files in `packages/cli-rs`, which needs `rustfmt`). Do not edit generated client files directly.
- Keep `@opencode/ai` (`packages/ai`) and `opencode-ai` (`packages/ai-rs`) in sync at all times; see `packages/ai/AGENTS.md` and `packages/ai-rs/AGENTS.md`.
- Keep runtime dependencies directed from Schema to Core and Protocol, then from Core and Protocol to Server. Client runtime code may depend on Schema and Protocol but never Core or Server; `sdk` composes Client, Core, and Server.
- This repository does not use Changesets. Do not add `.changeset` files; follow the existing release workflow instead.
- The default branch is `dev`. Base branches and worktrees on `origin/dev`, target PRs at `dev`, and diff against `origin/dev` unless told otherwise.

## Live TUI Testing

- Run `bun run dev:live` from a development worktree to test its TUI against the currently elected `opencode` background server and live sessions.
- Pass a directory after the script when needed, for example `bun run dev:live /path/to/project`.
- The script discovers the server with `opencode service status`, injects its private local credential from `opencode service get password`, and uses the `dev` TUI storage channel so tabs and other client-local state match the installed client.
- Prefer `dev:live` over plain `bun run dev` for this workflow. An implicit managed-service connection may replace the live server when the worktree client version differs; explicit `--server` warns and continues without replacing it.

## Desktop (OpenCode Rune)

- `packages/desktop` is a self-contained Rust/Rune Cargo workspace (native desktop app, WebGPU browser app, Windows installer, and shared Rune crates) with its own `Cargo.toml`, `Cargo.lock`, `AGENTS.md`, `ARCHITECTURE.md`, and `scripts/guardrails.sh` / `scripts/guardrails.ps1`.
- Always run Cargo commands and Rune scripts with working directory set to `packages/desktop` (for example, `cd packages/desktop && cargo run -p opencode-desktop` or `cd packages/desktop && pwsh scripts/guardrails.ps1`). Never pass `--manifest-path packages/desktop/Cargo.toml` from the monorepo root: Rune's `.cargo/config.toml` and workspace scripts expect `packages/desktop` as the current working directory.
- Read `packages/desktop/AGENTS.md` before making changes inside `packages/desktop`.
- Compiling `packages/cli` (`bun run build` / `bun run build:node`) embeds the Rune Web bundle from `packages/desktop/target/web`: build it first with `cd packages/desktop && pwsh scripts/web.ps1 -NoServe`, set `OPENCODE_WEB_DIR` to a prebuilt bundle, or pass `--skip-web-ui` for a headless CLI build.

## TUI Stories

- When a user asks for a TUI story, add a fixture-driven story under `packages/tui/src/feature-plugins/system/storybook` and register it in `index.tsx`.
- Render the real production component rather than a visual copy. Keep submissions and other side effects local to the story so it is safe to explore repeatedly.
- Expose the meaningful state dimensions through story keybindings and list them in `StoryFooter`; include a reset command when combinations can leave the fixture in a confusing state.
- Run a specific story with `OPENCODE_STORY=<story-id> bun run dev:live` from the development worktree, and exercise narrow and wide terminal sizes when layout is relevant.

## TUI Theme Tokens

- Choose theme tokens by semantic role, not by their current color. Do not use raw `theme.hue` values or borrow an unrelated semantic token to achieve a preferred appearance.
- Use `text.feedback` and `background.feedback` only for outcome or status feedback such as errors, warnings, success messages, and informational messages. Use `formfield` states for form-control text, ordinals, and selection markers, and `action` states for actions.
- If the theme does not expose a token for the required semantic role, extend the theme schema, defaults, resolution, and types with that role before using it in a component. Do not repurpose the nearest-looking existing token.
- When changing the public theme token surface, verify the built-in light and dark defaults and the custom-theme fallback path in addition to the affected TUI component.

## Branch Names

Use a short branch name of at most three words, separated by hyphens. Do not use slashes or type prefixes such as `feat/` or `fix/`.

Examples: `session-recovery`, `fix-scroll-state`, `regenerate-sdk`.

## Commits and PR Titles

Use conventional commit-style messages and PR titles: `type(scope): summary`.

Valid types are `feat`, `fix`, `docs`, `chore`, `refactor`, and `test`. Scopes are optional and must be a single `[a-zA-Z0-9-]+` package or area name (for example `core`, `opencode`, `tui`, `desktop`, `ui`, `sdk`, or `plugin`). Do not use comma-separated or multi-package scopes such as `feat(tui,desktop):` — pick the primary package or omit the scope.

Examples: `fix(tui): simplify thinking toggle styling`, `docs: update contributing guide`, `chore(sdk): regenerate types`.

## Pull Requests

- Before opening or updating a PR, load the `pull-request` skill in `.opencode/skills/pull-request`.
- Always use `.github/pull_request_template.md` verbatim, keeping all five required `###` headings (`### Issue for this PR`, `### Type of change`, `### What does this PR do?`, `### How did you verify your code works?`, `### Checklist`), checking at least one `Type of change` box and both `Checklist` boxes. Keep the write-up brief.
- `fix`, `chore`, and `test` PRs must reference an existing issue (`Closes #<number>` or `Fixes #<number>`) under `### Issue for this PR`; `feat`, `docs`, and `refactor` PRs are exempt.
- Keep each PR focused on one logical change. Split large or multi-feature diffs before opening; review automation closes oversized multi-feature PRs.
- For UI changes, include before/after screenshots or a short recording when practical.

## Style Guide

### General Principles

- Keep things in one function unless composable or reusable
- Validate unknown values once at the boundary that owns them. Pass typed values inward instead of repeating `typeof value === "object"` and property-existence checks. Do not defensively revalidate values already guaranteed by a schema, constructor, or internal type.
- Do not extract single-use helpers preemptively. Inline the logic at the call site unless the helper is reused, hides a genuinely complex boundary, or has a clear independent name that improves the caller.
- Before adding complexity for a speculative or vanishingly unlikely race or security edge case, explain the concrete failure mode, likelihood, and complexity cost to the user and get their buy-in. Do not silently expand scope for theoretical robustness.
- Avoid `try`/`catch` where possible
- Avoid using the `any` type
- Use Bun APIs when possible, like `Bun.file()`
- Rely on type inference when possible; avoid explicit type annotations or interfaces unless necessary for exports or clarity
- Prefer functional array methods (flatMap, filter, map) over for loops; use type guards on filter to maintain type inference downstream
- In `src/config`, follow the existing self-export pattern at the top of the file (for example `export * as ConfigAgent from "./agent.js"`) when adding a new config module.
- In Effect generators, bind services to named variables before calling methods. Do not use nested service yields such as `yield* (yield* Foo.Service).bar()`.

Reduce total variable count by inlining when a value is only used once.

```ts
// Good
const journal = await Bun.file(path.join(dir, "journal.json")).json()

// Bad
const journalPath = path.join(dir, "journal.json")
const journal = await Bun.file(journalPath).json()
```

### Destructuring

Avoid unnecessary destructuring. Use dot notation to preserve context.

```ts
// Good
obj.a
obj.b

// Bad
const { a, b } = obj
```

### Imports

- Never alias imports. Do not use `import { foo as bar } from "..."` or renamed imports like `resolve as pathResolve`.
- Never use type-position `import("...")` references such as `Schema.declare<import("@opencode/plugin/effect/plugin").Plugin["effect"]>`. Only when two imports genuinely collide on a name and no other option exists, an aliased type import (`import type { Plugin as PluginDefinition } from "..."`) is permitted as a last resort — still strongly preferred not to.
- Never use star imports. Do not use `import * as Foo from "..."` or `import type * as Foo from "..."`.
- If a namespace-style value is needed, import the module's own exported namespace by name, for example `import { Project } from "@opencode/core/project"`, then reference `Project.ID`.
- Prefer dynamic imports for heavy modules that are only needed in selected code paths, especially in startup-sensitive entrypoints. Destructure dynamic import bindings near the top of the narrowest scope that needs them so they read like normal imports. Avoid inline chains such as `await import("./module").then((mod) => mod.value())` or `(await import("./module")).value()`. Keep branch-specific imports inside the branch that needs them to preserve lazy loading.

### Variables

Prefer `const` over `let`. Use ternaries or early returns instead of reassignment.

```ts
// Good
const foo = condition ? 1 : 2

// Bad
let foo
if (condition) foo = 1
else foo = 2
```

### Control Flow

Avoid `else` statements. Prefer early returns.

```ts
// Good
function foo() {
  if (condition) return 1
  return 2
}

// Bad
function foo() {
  if (condition) return 1
  else return 2
}
```

### Complex Logic

When a function has several validation branches or supporting details, make the main function read as the happy path and move supporting details into small helpers below it.

```ts
// Good
export function loadThing(input: unknown) {
  const config = requireConfig(input)
  const metadata = readMetadata(input)
  return createThing({ config, metadata })
}

function requireConfig(input: unknown) {
  ...
}
```

- Keep helpers close to the code they support, below the main export when that improves readability.
- Do not over-abstract simple expressions into many single-use helpers; extract only when it names a real concept like `requireConfig` or `readMetadata`.
- Do not return `Effect` from helpers unless they actually perform effectful work. Synchronous parsing, validation, and option building should stay synchronous.
- Prefer Effect schema helpers such as `Schema.UnknownFromJsonString` and `Schema.decodeUnknownOption` over manual `JSON.parse` wrapped in `Effect.try` when parsing untrusted JSON strings.
- Add comments for non-obvious constraints and surprising behavior, not for obvious assignments or control flow.

### Schema Definitions (Drizzle)

Use snake_case for field names so column names don't need to be redefined as strings.

```ts
// Good
const table = sqliteTable("session", {
  id: text().primaryKey(),
  project_id: text().notNull(),
  created_at: integer().notNull(),
})

// Bad
const table = sqliteTable("session", {
  id: text("id").primaryKey(),
  projectID: text("project_id").notNull(),
  createdAt: integer("created_at").notNull(),
})
```

### Experimental API

- An experimental endpoint lives at `/api/experimental/<group>/...`, its OpenAPI identifier is `experimental.<group>.<method>`, and it lands in the SDK as `client.experimental.<group>.<method>`. Its description says "Experimental: may change without compatibility guarantees."
- `packages/protocol/test/experimental-identifiers.test.ts` enforces the path and identifier match in both directions; the SDK namespace follows from the path.
- An experimental field or parameter on a stable endpoint goes under an `experimental` key (`experimental.<name>`), the same way config does (`config.experimental.*`).
- New endpoints and new default behaviors start experimental.
- To graduate one, move the route out of `/api/experimental`, drop the `experimental.` prefix, and note it in `CHANGELOG.md`.
- Experimental HTTP routes change without aliases: rename or remove the route, then update the callers.
- A breaking move of shipped SDK or plugin API (including moving it under `experimental`) keeps the old path and type names as deprecated aliases of the new ones until the next minor, each marked `@deprecated` with the replacement and "Removed in the next minor". Generated SDK moves get them from the codegen (`compile(..., { aliases: true })` in `packages/client/script/generate.ts`), not by hand.
- Experimental plugin hooks are named `experimental.*` (`experimental.ws.handshake`).

### Feature Flags

- When you open a PR, decide whether the change needs a flag: new user-visible behavior, risky core changes, and anything not ready to release get one; fixes, refactors, docs and tests do not.
- Gate risky behavior, or behavior that lands over several PRs, with a key and a description in `packages/schema/src/config/flag.ts`, and read it with `Flag.enabled("<key>")` from `@opencode/core/flag`.
- Flags default to on in local and dev builds and off in releases, except `optInOnly` flags (such as `todo`), which require an explicit `OPENCODE_FLAGS=<key>` or `experimental.<key>: true` in every build.
- Say in the PR body which flag guards the change. The reserved switches `OPENCODE_FLAGS=all` and `experimental.all_flags: true` skip opt-in-only flags; use `all,-<key>` or `experimental.<key>: false` to opt out within the respective source.
- Ship a feature by deleting its flag and the checks that read it.

## Testing

- In `packages/core` and `packages/server`, unit tests are opt-in—the user decides when to add them. Skip permanent unit tests by default; only add one when asked or clearly warranted (security/auth boundary, durable state, or public contract).
- Verify changes by running the code or throwaway scripts, not by committing tests. Prefer `bun -e` (no file written); if you write a script, delete it when done and never commit it.
- When a change breaks an existing test, don't blindly rewrite it to pass: fix clear regressions, raise seemingly unintentional behavioral changes to the user, update the test only when the contract intentionally changed, or ask to delete it if obsolete.
- Prefer `@anomaly/tear` over large unit tests for stateful concurrency, restart, or lifecycle models.
- When writing or editing tests: confirm a new test fails before the fix, avoid mocks (`globalThis.*` only as a last resort), and test the actual implementation without duplicating logic.
- Tests cannot run from repo root (guard: `do-not-run-tests-from-root`); run from package directories such as `packages/core`.
- Before writing or changing tests, read the matching skill in `.opencode/skills`: `unit-tests` (bun test) or `tui-tests` (OpenTUI renderer tests). They cover what has made tests slow or flaky in CI.

## Checks

- While iterating on a change, don't run compile checks (`cargo check`, `clippy`, `bun typecheck`) or guardrail scripts. The build or run that produces what you're looking at is the only compile needed. Run checks and guardrails once, when preparing a PR.
- Run `bun run check` from the repository root as the canonical full lint and type-check verification.
- When changing files in UI packages (`packages/ui`), also run `bun run lint:changed`. `bun run check` does not run it, while CI's `typecheck` job runs `bun run lint:changed HEAD^1` and fails on warn-level `anti-slop` oxlint diagnostics.
- During focused iteration, run `bun typecheck` from the affected package directory (for example, `packages/core`). Never run `tsc` directly.
- Local `typecheck` scripts use `bun check`. CI and package publishing run `typecheck:tsc`, which uses the official TypeScript compiler (`@typescript/native`). When the two disagree, `tsc` is the source of truth; reproduce with `bun run typecheck:tsc` from the package directory.
- `bun check` aims to match TypeScript 7.1, not the `7.0.2` that `process.versions.typescript` reports (oven-sh/bun#46536). When `bun check` and `tsc` from the pinned `@typescript/native` report different errors, file a minimal, dependency-free repro at https://github.com/oven-sh/bun/issues, with the output of both. `bun check` writes no declaration files, so declaration-emit errors such as TS5088 or TS2883 are expected to appear only in `tsc`; do not report those.

## Plugin Loading

- Plugins load asynchronously. Server handlers never wait for them (`Plugin.awaitActivation`), never retry until something appears, and never turn slow plugins into a timeout or 503. This applies to reads and to actions such as `generate.*`, `rpc.call`, `vcs.init` and `websearch.query`.
- The server answers with what is loaded now: lists may be empty or partial on a cold Location, and an action whose model, provider or RPC hasn't loaded yet fails with not-found. That is expected, not a bug to fix on the server.
- Clients are responsible for making sure what they need is loaded before they call. Long-lived clients refresh on the matching `*.updated` event (`model.updated`, `agent.updated`, `skill.updated`, `integration.updated`, `plugin.updated`, ...). One-shot clients (CLI commands, ACP, SDK callers) wait on their side, for example by polling `plugin.list` or the entry they need. See `packages/cli/src/services/plugin-startup.ts`.
- Running the hooks that are registered and waiting for their result is fine (for example `hooks.trigger("session", "http.request", ...)`). What is not allowed is waiting for plugins to load first: if the plugin that adds a hook hasn't loaded yet, the call runs without that hook.

## Session Core

- Keep durable events minimal: record irreducible new facts and do not repeat state derivable by folding the ordered aggregate history. Enrich projections and read models with previous or derived state when consumers need self-contained views.
- Keep durable prompt admission separate from model execution. `Session.prompt(...)` publishes `session.inbox.enqueued`, whose projection inserts one durable `session_inbox` row, before scheduling advisory `SessionExecution.wake(sessionID)` unless `resume: false` requests admit-only behavior. Delivery publishes `session.inbox.delivered`; its projection consumes the inbox row and inserts the visible message in the same transaction. `session_inbox` stores only unconsumed work.
- Reusing a Session ID adopts the existing Session. Reusing a user or synthetic inbox item ID is idempotent when Session and type match: the first admission wins and the retried payload, metadata, and delivery mode are ignored, whether the item is still pending or already delivered (reconciled from the projected message without retained enqueue history). Cross-Session or cross-type reuse fails. Control items keep their operation-specific conflict behavior.
- Keep `SessionExecution` process-global and Session-ID based. Its local implementation owns the process-local Session coordinator and discovers placement through `SessionStore` plus `LocationServiceMap.get(session.location)` only when a drain starts; no layer should take a Session ID. Interruption targets the active process-local ownership chain for that Session; interruption of a known but idle or locally unowned Session is a no-op, while the public API rejects an unknown Session.
- Keep `SessionRunner`, model resolution, tool registry, permissions, and filesystem Location-scoped. Omitted `Location.workspaceID` means implicit-local placement; explicit workspace identity remains reserved for future placement semantics.
- Each step is one explicit `llm.stream` call that continues from reloaded history. Do not add an in-memory tool loop.
- Keep local Session drains process-local until clustering is implemented. `SessionRunCoordinator` joins explicit same-Session resumes, coalesces prompt wakeups, and allows different Sessions to run concurrently. A write-ahead execution claim marks a process-local busy period for restart recovery: terminal completion, failure, or user interruption releases it, while shutdown interruption and process death preserve it. Startup recovery resumes claimed Sessions with durable per-execution attempt accounting. Running subagent Jobs own recovery of the children they represent. The claim is a recovery marker, not clustered ownership, fencing, or an exactly-once guarantee.
- Keep delivery vocabulary explicit. Prompts steer by default. At safe step boundaries, steered compaction takes priority up to the first steered move control; other steers retain enqueue order. At an idle boundary, steers take priority; otherwise exactly one queued item delivers before the runner reevaluates continuation. Inbox items may be cancelled or changed between queue and steer before delivery. Promoting new user input resets the selected agent's step allowance; a batch of steers resets it once.
- One step is one logical LLM call; its durable record covers only the model-visible span. Do not write "provider turn", and do not use bare "turn" for a single call: "turn" is reserved for the future assistant-turn unit containing all steps from prompt promotion until the session would go idle.
- Keep event replay ownership separate from clustered Session execution ownership.
