export * as Email from "./email.js"

import { Schema } from "effect"
import { optional } from "./schema.js"
import { Rpc } from "./rpc.js"

/**
 * How an account authenticates:
 * - `app-password`: mailbox password / app password held in the credential store.
 * - `oauth`: provider OAuth tokens (device flow) held in the credential store.
 * - `bridge`: a local IMAP/SMTP bridge (e.g. Proton Mail Bridge) on loopback.
 * - `custom`: explicit host/port with app-password auth.
 */
export const AuthMode = Schema.Literals(["app-password", "oauth", "bridge", "custom"]).annotate({
  identifier: "Email.AuthMode",
})
export type AuthMode = Schema.Schema.Type<typeof AuthMode>

export const ProviderID = Schema.Literals(["gmail", "hotmail", "proton", "generic"]).annotate({
  identifier: "Email.ProviderID",
})
export type ProviderID = Schema.Schema.Type<typeof ProviderID>

/** What the agent may do with an account. Absent means the safe default: read yes, write no, trigger no. */
export interface Capabilities extends Schema.Schema.Type<typeof Capabilities> {}
export const Capabilities = Schema.Struct({
  read: optional(Schema.Boolean).annotate({ description: "Agent may read this inbox" }),
  write: optional(Schema.Boolean).annotate({ description: "Agent may send mail from this address" }),
  trigger: optional(Schema.Boolean).annotate({ description: "New mail feeds/wakes the agent" }),
}).annotate({ identifier: "Email.Capabilities" })

/** Per-account allowances on top of capabilities: who may receive, how often. */
export interface Allowances extends Schema.Schema.Type<typeof Allowances> {}
export const Allowances = Schema.Struct({
  sendAllowlist: optional(Schema.Array(Schema.String)).annotate({
    description: "Recipient addresses the agent may send to; absent means unrestricted",
  }),
  maxPerDay: optional(Schema.Int).annotate({ description: "Outbound mails per day per account" }),
}).annotate({ identifier: "Email.Allowances" })

export interface Trigger extends Schema.Schema.Type<typeof Trigger> {}
export const Trigger = Schema.Struct({
  target: optional(
    Schema.Struct({
      sessionID: optional(Schema.String),
      agent: optional(Schema.String),
    }),
  ).annotate({
    description: "Where new mail triggers deliver: a session id, or the agent whose newest session receives them",
  }),
  folders: optional(Schema.Array(Schema.String)).annotate({ description: "Folders watched for triggers" }),
  pollMs: optional(Schema.Int).annotate({ description: "Poll interval in milliseconds (effective floor: one loop tick)" }),
}).annotate({ identifier: "Email.Trigger" })

/** One connected mailbox. Secrets never live here — they live in the credential store, keyed `email:<key>`. */
export interface Account extends Schema.Schema.Type<typeof Account> {}
export const Account = Schema.Struct({
  label: optional(Schema.String).annotate({ description: "Human name shown in managers and logs" }),
  provider: optional(ProviderID).annotate({ description: "Preset hosts/auth; `generic` means explicit host/port" }),
  host: optional(Schema.String).annotate({ description: "IMAP/SMTP host override (generic providers, bridge)" }),
  port: optional(Schema.Int).annotate({ description: "IMAP port override" }),
  secure: optional(Schema.Boolean).annotate({ description: "TLS for IMAP/SMTP; default true" }),
  username: optional(Schema.String).annotate({ description: "Mailbox address or login; default the record key" }),
  auth: optional(AuthMode).annotate({ description: "Auth mode; default from the provider preset" }),
  clientId: optional(Schema.String).annotate({
    description: "OAuth client id for the device flow (Azure app / Google project); required when auth is oauth",
  }),
  scope: optional(Schema.String).annotate({
    description: "OAuth scope for the device flow; default from the provider preset",
  }),
  capabilities: optional(Capabilities),
  allowances: optional(Allowances),
  trigger: optional(Trigger),
}).annotate({ identifier: "Email.Account" })

export const Accounts = Schema.Record(Schema.String, Account).annotate({
  identifier: "Email.Accounts",
})
export type Accounts = Schema.Schema.Type<typeof Accounts>

export interface Config extends Schema.Schema.Type<typeof Config> {}
export const Config = Schema.Struct({
  /** Connected mailboxes keyed by a stable local name; the key doubles as the default username. */
  accounts: optional(Accounts).annotate({
    description: "Connected email accounts and their agent capabilities/allowances",
  }),
}).annotate({ identifier: "Email.Config" })

/** Provider presets: IMAP/SMTP endpoints, default auth mode and OAuth scope per provider. */
export const presets: Record<ProviderID, { imap: { host: string; port: number }; smtp: { host: string; port: number }; auth: AuthMode; scope?: string }> = {
  gmail: { imap: { host: "imap.gmail.com", port: 993 }, smtp: { host: "smtp.gmail.com", port: 465 }, auth: "app-password", scope: "https://mail.google.com/" },
  hotmail: { imap: { host: "outlook.office365.com", port: 993 }, smtp: { host: "smtp.office365.com", port: 587 }, auth: "oauth", scope: "https://outlook.office.com/IMAP.AccessAsUser.All offline_access" },
  proton: { imap: { host: "127.0.0.1", port: 1143 }, smtp: { host: "127.0.0.1", port: 1025 }, auth: "bridge" },
  generic: { imap: { host: "", port: 993 }, smtp: { host: "", port: 587 }, auth: "app-password" },
}

/** One account's secret state as the manager shows it. */
export interface SecretView extends Schema.Schema.Type<typeof SecretView> {}
export const SecretView = Schema.Struct({
  account: Schema.String,
  auth: AuthMode,
  stored: Schema.Boolean,
}).annotate({ identifier: "Email.SecretView" })

/** One account's connection-test result. */
export interface TestResultView extends Schema.Schema.Type<typeof TestResultView> {}
export const TestResultView = Schema.Struct({
  account: Schema.String,
  imap: Schema.Literals(["ok", "failed"]),
  imapError: optional(Schema.String),
  smtp: Schema.Literals(["ok", "failed"]),
  smtpError: optional(Schema.String),
}).annotate({ identifier: "Email.TestResultView" })

/** One account's OAuth device-flow sign-in state as the manager shows it. */
export interface OAuthStatusView extends Schema.Schema.Type<typeof OAuthStatusView> {}
export const OAuthStatusView = Schema.Struct({
  account: Schema.String,
  state: Schema.Literals(["idle", "pending", "authorized", "expired", "error"]),
  userCode: optional(Schema.String),
  verificationUri: optional(Schema.String),
  error: optional(Schema.String),
}).annotate({ identifier: "Email.OAuthStatusView" })

const Message = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))

/**
 * The manager RPC: secret state, connection tests and secret storage. Account
 * records themselves (capabilities, allowances, triggers) are central config —
 * the TUI manager writes them in place and the server hot-reloads them.
 */
export const Definition = Rpc.define({
  id: "evo.email",
  methods: {
    secrets: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Struct({ accounts: Schema.Array(SecretView) })),
    },
    test: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ account: optional(Schema.String) })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ results: Schema.Array(TestResultView) })),
      errors: { "email.refused": Message },
    },
    setSecret: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ account: Schema.String, password: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ stored: Schema.Boolean })),
      errors: { "email.refused": Message },
    },
    clearSecret: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ account: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Boolean })),
      errors: { "email.refused": Message },
    },
    oauthStart: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ account: Schema.String })),
      output: Schema.toStandardSchemaV1(OAuthStatusView),
      errors: { "email.refused": Message },
    },
    oauthStatus: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ account: Schema.String })),
      output: Schema.toStandardSchemaV1(OAuthStatusView),
      errors: { "email.refused": Message },
    },
  },
  events: {},
})