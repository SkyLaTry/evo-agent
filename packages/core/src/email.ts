import { Effect, Schema } from "effect"
import { Email } from "@opencode/schema/email"

export { Email }

/** A config record resolved against its provider preset: everything the transport needs, nothing secret. */
export interface Resolved {
  /** The config record key; doubles as the default username and the credential integration id suffix. */
  readonly key: string
  readonly label: string
  readonly provider: Email.ProviderID
  readonly auth: Email.AuthMode
  readonly username: string
  readonly imap: { readonly host: string; readonly port: number; readonly secure: boolean }
  readonly smtp: { readonly host: string; readonly port: number; readonly secure: boolean }
  readonly capabilities: { readonly read: boolean; readonly write: boolean; readonly trigger: boolean }
  readonly allowances: { readonly sendAllowlist?: readonly string[]; readonly maxPerDay?: number }
  readonly trigger: Email.Trigger | undefined
  /** OAuth device-flow client id (the user's own app registration); required when auth is oauth. */
  readonly clientId: string | undefined
  /** OAuth scope for the device flow; default from the provider preset. */
  readonly scope: string | undefined
}

/** Capability defaults: reading is allowed once an account is connected; sending and triggering are opt-in. */
export const canRead = (capabilities: Email.Capabilities | undefined) => capabilities?.read ?? true
export const canWrite = (capabilities: Email.Capabilities | undefined) => capabilities?.write ?? false
export const canTrigger = (capabilities: Email.Capabilities | undefined) => capabilities?.trigger ?? false

/** Merge one account record over its provider preset into a fully resolved descriptor. */
export const resolve = (key: string, account: Email.Account): Resolved => {
  const provider = account.provider ?? "generic"
  const preset = Email.presets[provider]
  const auth = account.auth ?? preset.auth
  // Bridge relays speak plaintext on loopback; every other auth mode speaks TLS.
  const secure = account.secure ?? (auth === "bridge" ? false : true)
  return {
    key,
    label: account.label ?? key,
    provider,
    auth,
    username: account.username ?? key,
    imap: {
      host: account.host ?? preset.imap.host,
      port: account.port ?? preset.imap.port,
      secure,
    },
    smtp: {
      host: preset.smtp.host,
      port: preset.smtp.port,
      secure,
    },
    capabilities: {
      read: canRead(account.capabilities),
      write: canWrite(account.capabilities),
      trigger: canTrigger(account.capabilities),
    },
    allowances: {
      ...(account.allowances?.sendAllowlist && { sendAllowlist: account.allowances.sendAllowlist }),
      ...(account.allowances?.maxPerDay !== undefined && { maxPerDay: account.allowances.maxPerDay }),
    },
    trigger: account.trigger,
    clientId: account.clientId,
    scope: account.scope ?? Email.presets[provider].scope,
  }
}

/** Resolve every configured account, keyed by record key. */
export const resolveAll = (accounts: Email.Accounts | undefined): Record<string, Resolved> => {
  const out: Record<string, Resolved> = {}
  for (const [key, account] of Object.entries(accounts ?? {})) out[key] = resolve(key, account)
  return out
}

export class EmailError extends Schema.TaggedError<EmailError>()("Email.Error", {
  reason: Schema.String,
}) {}

/**
 * Enforce the send allowances for one account: the write capability, the recipient allowlist and the
 * per-day outbound quota. `sentToday` is the count of mails this account has already sent today.
 */
export const checkSend = (
  account: Resolved,
  recipients: readonly string[],
  sentToday: number,
): Effect.Effect<void, EmailError> =>
  Effect.suspend(() => {
    if (!account.capabilities.write)
      return Effect.fail(
        new EmailError({ reason: `account "${account.key}" is read-only for the agent (capabilities.write is false)` }),
      )
    if (recipients.length === 0) return Effect.fail(new EmailError({ reason: "no recipients" }))
    const allowlist = account.allowances.sendAllowlist
    if (allowlist) {
      const allowed = new Set(allowlist.map((entry) => entry.toLowerCase()))
      for (const recipient of recipients)
        if (!allowed.has(recipient.toLowerCase()))
          return Effect.fail(
            new EmailError({ reason: `recipient ${recipient} is not on the send allowlist for "${account.key}"` }),
          )
    }
    const max = account.allowances.maxPerDay
    if (max !== undefined && sentToday >= max)
      return Effect.fail(new EmailError({ reason: `account "${account.key}" reached its daily quota (${max})` }))
    return Effect.void
  })

/** The credential integration id an account's secret lives under. */
export const credentialID = (key: string) => `email:${key}`

/** Normalize a recipient list: trim, drop empties, dedupe case-insensitively, keep first spelling. */
export const normalizeRecipients = (recipients: readonly string[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of recipients) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const lowered = trimmed.toLowerCase()
    if (seen.has(lowered)) continue
    seen.add(lowered)
    out.push(trimmed)
  }
  return out
}