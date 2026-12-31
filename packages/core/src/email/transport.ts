import { Effect, Schema } from "effect"
import imapflow from "imapflow"
import { simpleParser } from "mailparser"
import type { AddressObject } from "mailparser"
import { createTransport } from "nodemailer"
import type { Resolved } from "../email.js"

/** The secret an account needs to talk to its provider; `bridge` accounts need none. */
export type EmailSecret =
  | { readonly type: "app-password"; readonly password: string }
  | { readonly type: "oauth"; readonly accessToken: string }
  | { readonly type: "none" }

export class TransportError extends Schema.TaggedError<TransportError>()("Email.TransportError", {
  reason: Schema.String,
}) {}

/** One fetched message, reduced to what the agent and the trigger watcher need. */
export interface Message {
  readonly uid: number
  readonly from: string
  readonly to: string
  readonly subject: string
  readonly date: string
  readonly snippet: string
  readonly text: string
  readonly seen: boolean
}

export interface FetchOptions {
  readonly folder?: string
  readonly limit?: number
  /** IMAP search criteria; empty/undefined means "recent N". */
  readonly query?: { readonly unseen?: boolean; readonly from?: string; readonly subject?: string; readonly since?: Date }
}

/** One mailbox fetch: the messages plus the mailbox's UIDVALIDITY (null when the server omits it). */
export interface FolderFetch {
  readonly uidValidity: number | null
  readonly messages: Message[]
}

const fail = (reason: string) => Effect.fail(new TransportError({ reason }))

const imapAuth = (account: Resolved, secret: EmailSecret) => {
  if (account.auth === "bridge") return undefined
  if (account.auth === "oauth") {
    if (secret.type !== "oauth") return undefined
    return { user: account.username, accessToken: secret.accessToken }
  }
  if (secret.type !== "app-password") return undefined
  return { user: account.username, pass: secret.password }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Flatten a mailparser address header (singular or array) into one comma-joined address string. */
const headerAddresses = (header: AddressObject | AddressObject[] | undefined) =>
  (header === undefined ? [] : Array.isArray(header) ? header : [header])
    .flatMap((entry) => entry.value ?? [])
    .map((entry) => entry.address ?? "")
    .filter((entry) => entry)
    .join(", ")

/** Fetch messages from one account's mailbox. Enforces the read capability before connecting. */
export const fetchMessages = (
  account: Resolved,
  secret: EmailSecret,
  options: FetchOptions,
): Effect.Effect<FolderFetch, TransportError> =>
  Effect.gen(function* () {
    if (!account.capabilities.read)
      return yield* fail(`account "${account.key}" is not readable by the agent (capabilities.read is false)`)
    if (!account.imap.host) return yield* fail(`account "${account.key}" has no IMAP host; set host or a provider preset`)

    const client = new imapflow.ImapFlow({
      host: account.imap.host,
      port: account.imap.port,
      secure: account.imap.secure,
      auth: imapAuth(account, secret),
      logger: false,
    })
    const messages: Message[] = []
    let uidValidity: number | null = null
    yield* Effect.tryPromise({
      try: async () => {
        await client.connect()
        try {
          const mailbox = await client.mailboxOpen(options.folder ?? "INBOX")
          if (mailbox && typeof mailbox.uidValidity === "bigint") uidValidity = Number(mailbox.uidValidity)
          const criteria: Record<string, unknown> = {}
          if (options.query?.unseen) criteria.seen = false
          if (options.query?.from) criteria.from = options.query.from
          if (options.query?.subject) criteria.subject = options.query.subject
          if (options.query?.since) criteria.since = options.query.since
          // imapflow 2.x answers a rejected search with false and a closed mailbox with undefined;
          // both mean "nothing selectable", never a crash of the caller.
          const found = await client.search(Object.keys(criteria).length ? criteria : { all: true })
          const uids = Array.isArray(found) ? found : []
          const limit = options.limit ?? 20
          for (const uid of uids.slice(-limit)) {
            const fetched = await client.fetchOne(String(uid), { envelope: true, source: true, flags: true })
            if (!fetched) continue
            const parsed = fetched.source ? await simpleParser(fetched.source) : undefined
            messages.push({
              uid,
              from: headerAddresses(parsed?.from),
              to: headerAddresses(parsed?.to),
              subject: parsed?.subject ?? "",
              date: (parsed?.date ?? new Date()).toISOString(),
              snippet: (parsed?.text ?? "").slice(0, 500),
              text: parsed?.text ?? "",
              seen: fetched.flags?.has("\\Seen") ?? false,
            })
          }
        } finally {
          await client.logout().catch(() => undefined)
        }
      },
      catch: (error) => new TransportError({ reason: `IMAP fetch failed for "${account.key}": ${describe(error)}` }),
    })
    return { uidValidity, messages }
  })

export interface OutgoingMail {
  readonly to: readonly string[]
  readonly cc?: readonly string[]
  readonly bcc?: readonly string[]
  readonly subject: string
  readonly text: string
  readonly html?: string
  readonly replyTo?: string
}

/** The nodemailer transport for one account; bridge accounts authenticate with nothing. */
const smtpTransport = (account: Resolved, secret: EmailSecret) =>
  createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth:
      account.auth === "bridge"
        ? undefined
        : secret.type === "app-password"
          ? { user: account.username, pass: secret.password }
          : secret.type === "oauth"
            ? { user: account.username, accessToken: secret.accessToken }
            : undefined,
  })

/** Connect + auth probe for the manager's test-connection action. */
export const testImap = (account: Resolved, secret: EmailSecret): Effect.Effect<void, TransportError> =>
  Effect.tryPromise({
    try: async () => {
      const client = new imapflow.ImapFlow({
        host: account.imap.host,
        port: account.imap.port,
        secure: account.imap.secure,
        auth: imapAuth(account, secret),
        logger: false,
      })
      await client.connect()
      await client.logout().catch(() => undefined)
    },
    catch: (error) => new TransportError({ reason: describe(error) }),
  }).pipe(Effect.asVoid)

/** Connection + auth probe for the SMTP side; no message is sent. */
export const testSmtp = (account: Resolved, secret: EmailSecret): Effect.Effect<void, TransportError> =>
  Effect.tryPromise({
    try: () => smtpTransport(account, secret).verify(),
    catch: (error) => new TransportError({ reason: describe(error) }),
  }).pipe(Effect.asVoid)

/** Send one message from one account. The caller must have run the send-capability checks first. */
export const sendMail = (
  account: Resolved,
  secret: EmailSecret,
  mail: OutgoingMail,
): Effect.Effect<void, TransportError> =>
  Effect.gen(function* () {
    if (!account.smtp.host) return yield* fail(`account "${account.key}" has no SMTP host; set host or a provider preset`)
    const transport = smtpTransport(account, secret)
    yield* Effect.tryPromise({
      try: () =>
        transport.sendMail({
          from: account.username,
          to: mail.to.join(", "),
          ...(mail.cc?.length && { cc: mail.cc.join(", ") }),
          ...(mail.bcc?.length && { bcc: mail.bcc.join(", ") }),
          ...(mail.replyTo && { replyTo: mail.replyTo }),
          subject: mail.subject,
          text: mail.text,
          ...(mail.html && { html: mail.html }),
        }),
      catch: (error) => new TransportError({ reason: `SMTP send failed for "${account.key}": ${describe(error)}` }),
    })
  })