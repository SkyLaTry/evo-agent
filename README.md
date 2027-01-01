<div align="center">

# EVO

**Yodia's default agent engine** — a full terminal agent, forked from [OpenCode](https://github.com/sst/opencode).

Apache-2.0 (Yodia packaging and Yodia-authored modifications); upstream portions remain MIT.

[Install](#install) · [What it is](#what-it-is) · [Configuration](#configuration) · [Support](#support) · [License](#license)

</div>

## What it is

EVO is a terminal agent for building with AI in the terminal. It ships a
full TUI and a headless `run` path, durable sessions, Code Mode
(persistent REPL + scriptable tools), subagents, local and cloud
providers, MCP, skills, plugins, voice, email, dictation and the experimental JEPA world-model bridge (real hardware actuation behind explicit confirmation). It defaults
to upstream OpenCode behavior; Yodia changes are opt-ins.

This tree is **not** the Yodia desktop app. Yodia desktop is a separate
product, licensed **AGPL-3.0-or-later**. See `NOTICE.md` and Yodia
`docs/LICENSE-ARCHITECTURE.md`.

## Install

**One command — the full local-AI stack (recommended).** Installs EVO *and*
the [Yodia Smart Router](https://github.com/SkyLaTry/yodia-smart-router)
(local models), downloads the inference engine matched to your GPU
(CUDA > Vulkan > CPU) and starts + autostarts the router. EVO then detects
local models automatically — nothing else to do.

Windows — in PowerShell:

```powershell
irm https://github.com/SkyLaTry/evo-agent/releases/latest/download/install-fullstack.ps1 | iex
```

Linux / macOS — in bash:

```sh
curl -fsSL https://github.com/SkyLaTry/evo-agent/releases/latest/download/install-fullstack.sh | bash
```

macOS note: the router installs, but the engine CDN has no macOS packs yet —
point `YSR_LLAMA_SERVER` at your own llama-server or use LM Studio/Ollama.

**EVO only (no local router).** Prebuilt, self-contained binary; no Bun,
git or build step:

```powershell
irm https://github.com/SkyLaTry/evo-agent/releases/latest/download/install.ps1 | iex
```

```sh
curl -fsSL https://github.com/SkyLaTry/evo-agent/releases/latest/download/install.sh | bash
```

The installers verify every download against `SHA256SUMS`, install to
`~/.local/bin/evo` (Windows: `%USERPROFILE%\.local\bin\evo.exe`) and add it
to your PATH. Pin a version with `EVO_VERSION` / `$env:EVO_VERSION`. The
Windows binaries are not code-signed: on the first start SmartScreen may
show "More info" → "Run anyway". Cryptographic provenance (Sigstore
signatures, build attestations) and verification commands:
`docs/EVO-SIGNING.md`.

**Updates are automatic from then on**: when a new release appears, EVO
shows an update notice on the home screen (once per version); `/update`
installs it in place (checksum-verified) and points you at the restart.
`evo upgrade` does the same from a terminal.

**From source (development).** Requirements: [Bun](https://bun.sh) 1.4.4+.

```sh
bun run script/install-evo.ts
```

This builds this checkout and links the binary as `evo`
(`~/.local/bin/evo`). EVO uses its own `evo` XDG namespace
(`~/.config/evo`, `~/.local/share/evo`, own service, database and TUI
state) and never touches an installed OpenCode. To migrate providers from
an existing OpenCode setup, copy the provider configuration once into
`~/.config/evo`.

## Quick start

```sh
evo
```

Then type your first prompt in the composer. Use `ctrl+enter` to queue a
message, `shift+enter` for a newline, `F1` for the hotkey menu, and
`ctrl+c` to exit. Run `evo --help` for headless and service commands.

## Local models (optional)

EVO detects a running [Yodia Smart Router](https://github.com/SkyLaTry/yodia-smart-router)
(`ysr`) automatically — a local-first, OpenAI-compatible router for GGUF
models on your own hardware. The full-stack install above sets it up for
you; standalone, the YSR repository ships prebuilt `ysr` binaries for every
platform (no Node.js needed — download, verify against the `.sha256`, run;
its `install.ps1` / `install.sh` are development source-build installers).
Start the router
(`ysr serve`, default `http://127.0.0.1:18765`) and its models appear under
the provider `yodia-smart-router` in the model picker. On a fresh install
with no local models, EVO guides the first setup: a free online model to
test with, a fully local download ladder with live runnability badges, or a
plain-language explanation of online vs local AI. The model picker also
searches Hugging Face (`/models`, then `f3` — or *Browse all Hugging Face
models…* in the first-launch flow): any free GGUF model with its creator,
exact size and a live runnability badge, downloaded sha256-verified into the
router store.

## Configuration

Config lives in `~/.config/evo/opencode.json`. Providers, models,
agents, skills, MCP servers and plugins follow the upstream OpenCode
model; see `AGENTS.md` for the EVO-specific contracts (session inbox,
subagent model precedence, harnesses, JEPA, email, voice). Settings can
also be changed from inside the TUI; `cli.json` is read by both the TUI
and the server.

## Support

Report a bug or send feedback to [support@yodia.org](mailto:support@yodia.org).
The in-app **Report a bug / Send feedback** entry pre-fills version and
platform.

## Repository layout

- `packages/core` — session engine, runner, tools, harness bridge
- `packages/tui` — terminal interface
- `packages/cli` — `evo` command and headless paths
- `packages/client` — generated SDK
- `packages/schema` — shared types
- `docs/EVO-*.md` — design docs; `EVO.md` is the charter

## License

Apache-2.0 (Yodia packaging and Yodia-authored modifications); upstream
portions remain MIT — `LICENSE`, `LICENSES-MIT-OpenCode.txt`, `NOTICE.md`.
