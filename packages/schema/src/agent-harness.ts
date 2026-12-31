export * as AgentHarness from "./agent-harness.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/** How a harness takes a prompt and returns an answer, so EVO can drive it headlessly. */
export interface Contract extends Schema.Schema.Type<typeof Contract> {}
export const Contract = Schema.Struct({
  /** argv template; the literal token `{prompt}` is replaced by the flattened prompt. */
  argv: Schema.Array(Schema.String),
  /** Where the flattened prompt goes: `"stdin"` pipes it, `"argv"` replaces the `{prompt}` token (or appends when the template has none). */
  prompt: Schema.Literals(["stdin", "argv"]),
  /** `"text"` treats stdout as the answer; `"json"` parses it and pulls the answer text out of the result envelope. */
  output: Schema.Literals(["text", "json"]),
})

/**
 * One model a service harness is configured with, pushed into it before each
 * message so it runs on the model EVO resolved for the session. Carries
 * enough to describe an OpenAI-compatible chat model (provider, model name,
 * endpoint, placeholder API key, extra kwargs such as `extra_headers`).
 */
export interface ModelConfig extends Schema.Schema.Type<typeof ModelConfig> {}
export const ModelConfig = Schema.Struct({
  /** Harness-side provider id, e.g. `"other"` (OpenAI-compatible). */
  provider: Schema.String,
  /** Model name as the harness's provider expects it, e.g. `openai/gpt-5` or a local model id. */
  name: Schema.String,
  /** Endpoint base URL; absent means the provider's own default. */
  apiBase: optional(Schema.String),
  /** API key for the provider; absent means the harness has no key. */
  apiKey: optional(Schema.String),
  /** Extra LiteLLM kwargs, e.g. `extra_headers` for a Host-header override. */
  kwargs: optional(Schema.Record(Schema.String, Schema.Json)),
})

/** How a service-shaped harness (a local HTTP endpoint, e.g. a Docker container) takes a prompt. */
export interface Service extends Schema.Schema.Type<typeof Service> {}
export const Service = Schema.Struct({
  /** Base URL of the harness endpoint, e.g. `http://127.0.0.1:5080`. */
  baseURL: Schema.String,
  /** POST path that runs a prompt and returns the answer (JSON). */
  messagePath: Schema.String,
  /** GET/POST path whose JSON settings include the API token, for re-auth after a 401. */
  settingsPath: Schema.String,
  /** JSON field of the message response carrying the answer text. */
  responseField: Schema.String,
  /** GET path that returns a CSRF token, used to call session-only endpoints. */
  csrfPath: optional(Schema.String),
  /** POST path that sets the harness's chat and utility models. */
  modelConfigPath: optional(Schema.String),
  /** API token sent as `X-API-KEY`; absent means it is picked from the settings endpoint. */
  apiKey: optional(Schema.String),
  /** Chat model pushed into the harness before each message. */
  chatModel: optional(ModelConfig),
  /** Utility model pushed alongside the chat model. */
  utilityModel: optional(ModelConfig),
})

/** One known agent harness: how to find it on the machine and how to run it headlessly. */
export interface Definition extends Schema.Schema.Type<typeof Definition> {}
export const Definition = Schema.Struct({
  id: Schema.String.annotate({ identifier: "AgentHarness.ID" }),
  label: Schema.String,
  /** Binary names that identify the harness on PATH. */
  bins: Schema.Array(Schema.String),
  /** Config directories whose presence corroborates an installation. */
  dirs: Schema.Array(Schema.String),
  /** CLI shape; absent until the harness's headless contract is verified on a real machine. */
  contract: optional(Contract),
  /** HTTP-service shape (e.g. Agent Zero's Docker web UI); takes the place of `contract`. */
  service: optional(Service),
  notes: optional(Schema.String),
})

/**
 * A harness opt-in in the central config `harnesses` record. The legacy
 * boolean form (`{"hermes": true}`) means enabled with no customization;
 * the struct form carries the display name and extra context prompt the
 * user set up, and `enabled: false` keeps that setup while deactivating
 * the harness (it drops out of the Available agents and into Disabled).
 */
export interface OptIn extends Schema.Schema.Type<typeof OptIn> {}
export const OptIn = Schema.Struct({
  enabled: Schema.Boolean,
  name: optional(Schema.String),
  prompt: optional(Schema.String),
  /** Service-harness overrides (e.g. Agent Zero's URL); absent means the definition's default. */
  url: optional(Schema.String),
  /** Service-harness API token (e.g. Agent Zero's MCP server token); absent means it is picked from the endpoint. */
  apiKey: optional(Schema.String),
  /** Chat model pushed into a service harness before each message; absent means the harness keeps its own. */
  chatModel: optional(ModelConfig),
  /** Utility model pushed alongside the chat model; defaults to the chat model. */
  utilityModel: optional(ModelConfig),
}).annotate({ identifier: "AgentHarness.OptIn" })

/**
 * The harnesses EVO knows how to find. Contracts are recorded only once verified on a real
 * machine; an entry without one is detected and listed, but not runnable until its contract lands.
 */
export const Definitions: readonly Definition[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    bins: ["claude"],
    dirs: ["~/.claude"],
    // `--permission-mode manual` is explicit: headless runs never bypass
    // permission checks. Hermes and OpenClaw expose no equivalent flag, so
    // they run under their own configured permissions (see docs).
    contract: { argv: ["claude", "-p", "--permission-mode", "manual", "{prompt}"], prompt: "argv", output: "text" },
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    bins: ["openclaw"],
    dirs: ["~/.openclaw"],
    contract: {
      argv: ["openclaw", "agent", "--message", "{prompt}", "--json", "--local"],
      prompt: "argv",
      output: "json",
    },
  },
  {
    id: "hermes",
    label: "Hermes Agent",
    bins: ["hermes"],
    dirs: ["~/.hermes"],
    contract: { argv: ["hermes", "-z", "{prompt}"], prompt: "argv", output: "text" },
  },
  {
    id: "agent-0",
    label: "Agent Zero",
    // `az` is also Azure CLI's binary, so it can't identify Agent Zero;
    // presence comes from the HTTP probe in harness-agents instead.
    bins: ["agent-zero"],
    dirs: ["~/.agent-zero"],
    // Agent Zero runs as a Docker web UI, not a CLI: the harness drives
    // `POST /api/api_message` with the MCP server token, which EVO picks
    // from settings via `/api/settings_get` (CSRF dance) after a 401. The
    // models are synced into Agent Zero's model_config before each message
    // (see the model sync in the harness plugin), not chosen by the harness.
    service: {
      baseURL: "http://127.0.0.1:5080",
      messagePath: "/api/api_message",
      settingsPath: "/api/settings_get",
      responseField: "response",
      csrfPath: "/api/csrf_token",
      modelConfigPath: "/api/plugins/_model_config/model_config_set",
    },
    notes: "Runs in Docker (agent0ai/agent-zero) on :5080. /harnesses checks Docker and offers to download, start, stop and update it.",
  },
]