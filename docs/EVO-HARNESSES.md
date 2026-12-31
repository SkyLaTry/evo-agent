# EVO harnesses & writing devices

Two capability systems that extend what an EVO session can reach: the
**agent-harness registry** (machine-installed agent runtimes used as
subagents) and **writing-device detection** (which screen the user is typing
from). Both are local-first: everything runs on the user's machine, and EVO
never pretends a device can do something the platform forbids.

## Agent harnesses

EVO can drive agent harnesses installed on the machine (Claude Code,
OpenClaw, Hermes Agent, Agent Zero, …) as first-class subagents:

- **Registry** — `packages/schema/src/agent-harness.ts` owns the known-harness
  definitions (id, label, PATH binaries, config dirs, headless contract). A
  contract is recorded only after it is verified on a real machine; an entry
  without one is detected and listed but not runnable.
- **Service harnesses** — some harnesses are HTTP services, not CLIs. Agent
  Zero runs in Docker (`agent0ai/agent-zero`) as a web UI on `127.0.0.1:5080`;
  its definition carries a `service` shape (`baseURL`, `messagePath`,
  `settingsPath`, `responseField`, plus `csrfPath` and `modelConfigPath`) and
  no CLI contract. The bridge POSTs the flattened prompt to `/api/api_message`
  with an `X-API-KEY` and reads `response`; a 401 triggers a one-time re-fetch
  of the key from `/api/settings_get` (via the `Origin`-header + `/api/csrf_token`
  session). The harness plugin registers a picker-hidden mirror of every
  available chat model under `harness-<id>/` and the subagent tool routes the
  session or subagent model through that mirror, so a service harness follows
  the same override/preference/inheritance precedence as ordinary subagents
  instead of always using a hardcoded model. The bridge reads the mirror's
  `harnessModel` native option and pushes it into the harness's `model_config`
  before each message (a loopback `apiBase` is rewritten to
  `http://host.docker.internal:…`). When the opt-in also carries
  `chatModel`/`utilityModel` (`harnesses` record), those still apply as the
  fallback chat model and the utility model. `/harnesses` probes Docker
  (`docker info`), asks before downloading (`docker pull` +
  `docker run -d --restart unless-stopped -p 127.0.0.1:5080:80 -v a0_usr:/a0/usr`),
  and can start (`d`), safely stop without removing the volume (`s`), and update
  to the newest build (`u`). The opt-in struct may also carry `url` and `apiKey`
  overrides.
- **Discovery** — the `opencode.harness-agents` core plugin
  (`packages/core/src/plugin/harness-agents/`) probes PATH (`Bun.which`) and
  config directories at startup and on every `config.updated` event.
- **Opt-in** — the central config `harnesses` record is the source of truth.
  Each entry is either the legacy boolean (`{"openclaw": true}`) or a setup
  struct `{ enabled, name?, prompt? }`: `name` renames the agent for display
  (the id stays `harness-<id>`), `prompt` is extra context prepended to its
  instructions, and `enabled: false` keeps the setup while deactivating the
  harness. The `/agents` list (`packages/tui/src/component/dialog-agent.tsx`)
  is the main surface: installed-but-unactivated harnesses appear under
  **Discovered**, activated ones under **Available**, deactivated ones under
  **Disabled** (shown only while any exist); F6 manages name, prompt,
  activation and opt-in removal. The `/harnesses` page
  (`packages/tui/src/feature-plugins/system/harnesses.tsx`) still lists every
  known harness with installed/enabled/contract state and toggles the record
  in `~/.config/evo/opencode.json`; the server's config watcher makes the
  change live without a restart.
- **Execution** — enabled harnesses get a loopback **bridge**
  (`harness-agents/bridge.ts`): an OpenAI-compatible chat-completions endpoint
  (127.0.0.1, ephemeral port, bearer token) that flattens the conversation into
  one prompt, runs the harness CLI headlessly, and returns its answer as a
  completion. The bridge runs **one invocation per harness at a time**: a
  second concurrent request for the same harness is refused with HTTP 409
  instead of racing the first. Each enabled harness also registers an
  `harness-<id>` provider (openai-compatible package, baseURL = bridge) and an
  `harness-<id>` agent (mode `subagent`), so harnesses appear in the normal
  subagent list (@-mentions, the subagent tool, `/agents`) but never in the
  Shift+Tab agent cycle — enabling a harness never auto-enables it as a session
  agent — and work through every existing session machinery. The bridge's `default` model is registered
  picker-hidden (`status: deprecated`, the claude-agent precedent): harnesses
  surface as agents (@-mentions, the subagent tool, `/agents`), never as
  `/models` choices, while the agent's model reference still resolves.
- **Permissions** — EVO does not inherit harness permissions into EVO
  session controls. Claude Code runs with `--permission-mode manual` (no
  bypass); Hermes and OpenClaw expose no equivalent flag, so they run under
  their own configured permissions — enabling a harness means delegating to
  it on those terms. Never add `--dangerously-skip-permissions` / `--yolo`
  to a contract.
- **Honesty** — a harness keeps its own brain, tools and credentials. When a
  harness is unconfigured (no model, no keys, not logged in), its own error
  text surfaces through the bridge verbatim; EVO neither fixes nor hides it.
  Harness prompts travel as argv tokens; a single argument is bounded by the
  platform's per-argument limit (~128 KiB on Linux), so extremely long flattened
  conversations can fail at spawn with an OS error — that error surfaces too.
