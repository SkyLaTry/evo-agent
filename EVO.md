# EVO

EVO is Yodia's default agent engine — a fork of
[OpenCode](https://github.com/sst/opencode) (MIT upstream), packaged by
Yodia as Apache-2.0 with the upstream MIT notice retained. It is the engine
behind Yodia's built-in agent seat and ships as its own CLI: `evo`. It is
**not** an OpenCode release.

- **Base:** OpenCode `dev` branch at commit
  `262817d73c305fab9efe601a580838b060ce6d5b` (2026-12-22 21:14 UTC),
  package version 2.6.7. Upstream remote: `origin` → `https://github.com/sst/opencode.git`.
  Work branch: `main`.
- **License:** Apache-2.0 for Yodia packaging and Yodia-authored
  modifications; upstream portions remain MIT. See `LICENSE`,
  `LICENSES-MIT-OpenCode.txt` and `NOTICE.md`. Internal `@opencode/*`
  package names and the `opencode` integration IDs stay as upstream — only
  user-visible branding changes.
- **Not in this product:** agent swarms and LAN/Tailscale mirroring are
  deliberately absent here.
- **Default behaviour:** exactly OpenCode, apart from EVO visual branding
  (`EVO` logo/title, default `evo` theme in main/mini TUI, one-time splash,
  sidebar pet on by default, `ctrl+enter` queues a message). No forced RLM,
  no forced Python kernel, no forced exec modes. EVO adds opt-ins, it does
  not replace non-visual defaults beyond those listed.
- **Frontend-first:** branding, layout and session UX come first; backend
  changes are the minimum needed to support a frontend feature.

## Installed command

`evo` is installed as a local command (`~/.local/bin/evo` →
`~/.local/lib/evo/bin/evo`) from this checkout:

    bun run script/install-evo.ts

The build uses Bun 1.4.4+ (a private toolchain is reused or downloaded
under `~/.local/share/evo/toolchain`). EVO is fully separate from
OpenCode: it uses its own XDG namespace (`~/.config/evo`,
`~/.local/share/evo`, `~/.local/state/evo`, `~/.cache/evo`) and channel
`evo`, so its config, database, service registration and TUI state are
never shared with an installed OpenCode, and OpenCode is never modified.
Bash, zsh and fish completions are regenerated on install. The build
reports the upstream base version (`packages/cli` version) so provider
version gates such as the free OpenCode Zen models keep working; the `evo`
channel still isolates all EVO data and services.

Moving from an existing OpenCode install is a one-time copy, not a
dependency: copy the provider blocks you want into
`~/.config/evo/opencode.json`, and run `opencode auth export >
/tmp/auth.json` followed by `evo auth import /tmp/auth.json` to bring over
connected integrations. The built-in OpenCode Zen models appear without
configuration; Magnitude (and any other configured provider) comes from the
copied provider block. Plugins and skills are only loaded from EVO's own
config/project directories, so copy those too if wanted. This local build is
headless (`--skip-web-ui`): the terminal CLI/TUI is complete, while the
desktop/web GUI stays a Phase 4 item.

## RLM in EVO

OpenCode already has an RLM-like runtime: **Code Mode** (`packages/codemode`
+ `packages/core/src/codemode`). The model writes JavaScript that calls tools
as functions through a confined interpreter, and with the `codemode_repl`
flag a session keeps a **persistent REPL** (top-level declarations survive
across `execute` calls, persisted to SQLite). With `codemode_agents`, scripts
can spawn subagents via `agent()` / `agent.start()` and single model calls
via `llm()`.

EVO maps the Prime/EVO RLM idea onto that existing runtime instead of
porting the Python kernel:

| Prime/EVO RLM | EVO equivalent |
|---|---|
| Persistent Python REPL (`ipython`) | Persistent Code Mode REPL (`execute`, `codemode_repl`) |
| `rlm(...)` child agents | `agent()` / `agent.start()` (`codemode_agents`) |
| `bash()` in kernel | `tools.shell` / full Code Mode globals |
| Per-session daemon continuity | OpenCode session + warm REPL interpreters |
| Heartbeats, goals | OpenCode goal plugin and automation jobs |
| `/refine` continual harness | `evo.harness` store + propose → approval → apply/rollback RPC (`docs/EVO-REFINE.md`) |

RLM is **per-session**, toggled with `/rlm` (aliases: `/rlm on`, `/rlm off`)
in the TUI. The toggle stores `evo.rlm` in the session metadata
(`session.update` PATCH, merged client-side). `SessionContext.select` in
`packages/core/src/session/context.ts` then forces Code Mode `full` + `repl`
(+ `agents` when the agents implementation is loaded) for that session,
whenever Code Mode is available, regardless of the global flags. Turning RLM
off restores the flag-driven mode.

Known limits:

- The `codemode-agents` skill (advanced fan-out patterns) is still
  flag-gated; RLM sessions get `agent()`/`llm()` plus the core guide.
- No Python kernel. Heartbeats/goals use OpenCode's own goal and automation
  seams. Refine is re-implemented on the `evo.harness` RPC: see below.

## Refine (continual harness)

`/refine [--global] [instructions]` proposes edits to EVO's continual
harness store through the `evo.harness` RPC: global
`harness/harness_state.json` under the config dir, session-local
`harness/<sessionID>.json` under the state dir, merged local-over-global and
injected as the `evo/harness` instruction source. A separate proposal model
call produces a JSON proposal; the TUI shows it for approval before
`apply` (baseline-digest checked) or `rollback`. An opt-in idle review gate
may propose automatically, but only into the local scope — global changes
always need manual approval. Details: `docs/EVO-REFINE.md`. EVO feature
comparison: `docs/EVO-VS-EVO.md`. Message queuing/steering review:
`docs/EVO-SESSION-INBOX.md`.

## Voice and sounds

Attention sounds already cover completion, questions, permissions and errors.
`attention.celebration` adds an independent, opt-in celebration sound and the
agent `celebrate` tool. `voice.enabled` adds opt-in spoken replies through Edge
TTS, ElevenLabs or a local Voicebox server, configured with `/voice` and listed
under Voice in `/settings`. The TUI owns synthesis; `cli.json` settings are
read by both the TUI and the server (celebrate, subagent-model, harness
auto-refine), so they are not purely TUI-local files. Details:
`docs/EVO-VOICE.md`.

## Network and privacy

EVO sends no telemetry, statistics, analytics or traces to OpenCode. Update
checks are off only when the install's config sets `update: "disable"` (the
default policy is `notify`); the automatic contact with OpenCode
infrastructure is the model-catalog GET (User-Agent only, refreshed on a TTL),
plus model-provider traffic when OpenCode-hosted models are used. OTLP export
is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and session sharing is not
implemented in this v2 tree. Full inventory: `docs/EVO-NETWORK.md`.

## Phase plan

1. **Frontend (done):** EVO branding (logo, titles, dialogs), home
   tagline, `/rlm` toggle, dock/sidebar RLM state, sidebar dock-fit.
2. **Backend (done):** RLM job promotion, `agent()` for RLM-only sessions.
   Live-verified 2026-12-23 (see `docs/EVO-RLM.md`).
3. **TUI polish (done):** `evo` theme pack (warm ember surfaces and accent,
   default in the main and mini TUI; `opencode` stays selectable), EVO
   wordmark logo, context sub-cell gauge (sidebar, plus the footer
   on wide terminals), ambient agents block in sidebar slots, first-run
   EVO splash once per local state store (gated on animations and terminal
   size), a sidebar Activity rail with shared section rules,
   and EVO copy across titles, epilogue, mini splash, crash and update
   surfaces.
4. **EVO features (shipped, opt-in):** per-session `/rlm` and depth cap,
   `/sources` sources-list toggle, machine
   harnesses via the loopback bridge, sidebar pet and
   `/timer`, `/refine` harness store with auto review gate, voice/sounds,
   skills + marketplace, Vercel AI Gateway and Yodia Smart Router providers.
   Docs: `docs/EVO-*.md`.
5. **GUI (next):** `packages/desktop` (Rune) branding/polish — Phase 4.
6. **No bloat rule:** every addition must reuse an existing seam (Keymap
   commands, session metadata, Code Mode modes, plugin hooks). If a feature
   needs a new package, it needs a written reason first.

## Verification

- `bun install` at the repo root, then `bun typecheck` in each touched
  package (`packages/core`, `packages/tui`, `packages/ai`, `packages/cli`,
  `packages/schema`).
- TUI: `bun run dev` / `bun run dev:live` and check the EVO logo, home
  tagline, terminal title, first-run splash (once only), `evo` theme,
  context gauge, agents block, and `/rlm` toast + session metadata. Fast
  checks: `bun test test/component/gauge.test.tsx
  test/component/evo-splash.test.tsx test/feature-plugins/sidebar-context.test.tsx
  test/mini/theme.test.ts` in `packages/tui`.
- Core: RLM override, harness and refine have committed tests;
  core unit tests remain opt-in per upstream `packages/core` conventions
  except where a feature is a security/auth or durable-state boundary.
