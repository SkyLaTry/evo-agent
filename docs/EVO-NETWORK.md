# EVO outbound network audit

Date 2026-12-23. Scope: `packages/core/src`, `packages/cli/src`,
`packages/tui/src`, `packages/server/src`, `packages/ai/src`, plus package
manifests. Method: search for `fetch`, `HttpClientRequest`, telemetry/analytics
library names and hosts; read every OpenCode-host reference; check the running
process's sockets and the active environment.

## Verdict

- **No telemetry, analytics, crash reporting or automatic trace upload to
  OpenCode exists in EVO.** No PostHog, Segment, Mixpanel, Amplitude,
  Datadog, Bugsnag or Sentry code is imported at runtime. `@sentry/solid` and
  `@sentry/vite-plugin` exist only as root devDependencies and are referenced
  by no source file.
- **No OpenTelemetry exporter runs by default.** The CLI builds
  `Observability.layer` with `OTEL_EXPORTER_OTLP_ENDPOINT` /
  `OTEL_EXPORTER_OTLP_HEADERS`; with no endpoint it installs only local
  console/file logging. Neither variable is set on this machine.
- **Update checks to `opencode.ai` are disabled** by `"update": "disable"` in
  `~/.config/evo/opencode.json` (the update policy check skips the request).
- **Session sharing is not implemented in this v2 tree.** The `share` config
  field and legacy `session_share` / `share_url` columns remain from v1, but
  nothing uploads a session; the config also says `"share": "disabled"`.
- **`evo stats` is local.** It reads aggregate statistics from the local server
  and prints them; `opencode.ai` appears only as a footer label.
- **The main automatic contact with OpenCode infrastructure is the model
  catalog** at `models.opencode.ai`: a GET with the app User-Agent, no user
  content. Using OpenCode-hosted models also sends prompts to
  `opencode.ai/inference`, which is model-provider traffic, not telemetry.
- **Live check:** the running `evo` service (`127.0.0.1:46548`) had no
  established outbound connections when audited.

## Every outbound path found

| Destination | Trigger | Data | User content? | Control |
|---|---|---|---|---|
| Selected model provider (any base URL) | Every prompt / tool turn | Messages, tool calls, files the user attaches | Yes | Choose the provider/model |
| `opencode.ai/inference/*` (OpenCode Zen) | Using an `opencode` provider model | Prompts and replies | Yes | Don't use those models |
| `opencode.ai/console`, `/zen/go/v1/usage` | OpenCode Console/Go models, usage dialogs | Account/usage data and model requests | Yes for model requests | Provider choice |
| `models.opencode.ai` | Startup and background catalog refresh (5-minute TTL) | App User-Agent (name, channel, version); no conversation | No | Bundled snapshot serves first; not currently exposed as a config option. Fetch is not disabled — refreshes do occur |
| `opencode.ai/update/api/...`, `opencode.ai/v2/install` | Update check/install | Channel, artifact, distribution, current version | No | `update: "disable"` (current), `notify`, `auto` |
| `opencode.ai/oauth/opencode/client.json` | MCP OAuth client registration | Public OAuth client metadata | No | Only when connecting an OAuth MCP server |
| `opencode.ai/api/websearch` | OpenCode-provider web search tool | Search query | Yes | Disable websearch / use another provider |
| `opencode.ai/api/v2/skills/<slug>` | OpenCode provider skill fetch | Skill slug | No | Provider choice |
| OAuth/token endpoints of providers (OpenAI, GitHub Copilot, xAI, GitLab, Google, Poe, Snowflake, Anthropic, …) | User signs in | Auth codes, device codes, refresh tokens | No | User action |
| MCP servers (local or remote) | User-configured MCP | Depends on server | Yes | MCP configuration |
| Web fetch / web search providers | Agent or user fetches/searches | URL or query | Yes | Tool use and provider config |
| npm / GitHub | Plugin add, package install, ripgrep download at build time | Package names, build downloads | No | User action |
| Push callback URLs | Phone notifications registered by the user | Notification title/body, session id, directory | Yes (summary) | Remove devices / disable push |
| OTLP collector | Only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set | Logs/traces (may include prompts) | Potentially | Leave the env unset |
| `speech.platform.bing.com` / `api.msedgeservices.com` | Edge TTS (`/voice`, auto-speak) | Reply text | Yes | Voice off (default) |
| `api.elevenlabs.io` | ElevenLabs voice | Reply text + API key | Yes | Voice off / another provider |
| `127.0.0.1:17493` (Voicebox) | Voicebox voice | Reply text | Stays local | Voice off / local server |
| Local model servers (`127.0.0.1`) | Local providers, incl. Yodia Smart Router (`127.0.0.1:18765`) | Prompts | Stays local | Provider config |
| `registry.npmjs.org` | Marketplace skill/plugin search (`/marketplace`) | Search query only | No | User action; installs go through upstream `plugin add` / `skill add` |
| `ai-gateway.vercel.sh` | Vercel AI Gateway catalog and model requests | Bearer key, prompts | Yes for model requests | Only when a gateway key is configured |
| Harness CLIs (Claude Code, OpenClaw, Hermes) | Enabled harness subagents | Prompts, via the harness's own providers | Yes | Opt-in via central `harnesses` config; harness CLIs have their own network behaviour |
| Git remotes, remote machines, browser tunnel | User/agent actions | Repo or command data | Yes | User action |

## Provider attribution headers

OpenRouter (and the shared attribution helper) send
`HTTP-Referer: https://opencode.ai/` and `X-Title: opencode`, and webfetch
sends an `OpenCode-User/1.0; +https://opencode.ai` User-Agent to fetched
sites. These are third-party branding headers, not telemetry to OpenCode, but
they identify the client as OpenCode. They can be rebranded if desired.

## What would change the picture

- Using OpenCode Zen / Go / Console models sends prompts and usage to
  `opencode.ai` by design.
- Setting `OTEL_EXPORTER_OTLP_ENDPOINT` enables trace/log export to that
  endpoint.
- Enabling update checks (`update: "auto"` / `"notify"`) re-enables requests to
  `opencode.ai` with version/channel metadata.
- Using the OpenCode websearch tool, OAuth MCP servers, or remote MCP servers
  contacts those services.

No code change was required for the stated goal: nothing in EVO
automatically reports usage, statistics, analytics or traces to OpenCode.
