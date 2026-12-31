export * as EmailService from "./service.js"

import { Cause, Context, Effect, Layer, Schedule } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Email } from "@opencode/schema/email"
import { Integration } from "@opencode/schema/integration"
import type { Entry } from "@opencode/schema/config"
import { Config } from "../config.js"
import { Credential } from "../credential.js"
import { KV } from "../kv.js"
import { Session } from "../session.js"
import type { SessionSchema } from "../session/schema.js"
import { checkSend, credentialID, normalizeRecipients, resolveAll, EmailError, type Resolved } from "../email.js"
import { advance, migrateStored, type FolderState } from "./watch-state.js"
import {
  exchangeGoogleCode,
  flowOf,
  googleAuthUrl,
  pkcePair,
  pollDeviceToken,
  refreshTokens,
  requestDeviceCode,
  startCallbackServer,
  type OAuthTokens,
} from "./oauth.js"
import { fetchMessages, sendMail, testImap, testSmtp, TransportError, type EmailSecret, type Message } from "./transport.js"

export class Service extends Context.Service<Service, Interface>()("@opencode/Email") {}

/** One account as the UI and the agent tool see it: no secrets, capabilities resolved. */
export interface AccountView {
  readonly key: string
  readonly label: string
  readonly provider: Email.ProviderID
  readonly auth: Email.AuthMode
  readonly username: string
  readonly capabilities: { readonly read: boolean; readonly write: boolean; readonly trigger: boolean }
  readonly allowances: { readonly sendAllowlist?: readonly string[]; readonly maxPerDay?: number }
  readonly trigger: boolean
  readonly secretStored: boolean
}

export interface ReadInput {
  readonly account: string
  readonly folder?: string
  readonly limit?: number
  readonly unseen?: boolean
  readonly from?: string
  readonly subject?: string
}

export interface SendInput {
  readonly account: string
  readonly to: readonly string[]
  readonly cc?: readonly string[]
  readonly bcc?: readonly string[]
  readonly subject: string
  readonly text: string
  readonly html?: string
}

export interface WatcherView {
  readonly account: string
  readonly pollMs: number
  readonly lastPollAt: number | undefined
  readonly error: string | undefined
  readonly folders: readonly { readonly name: string; readonly lastUid: number; readonly uidValidity: number | null; readonly delivered: number }[]
}

export interface Interface {
  /** Every configured account with its resolved capabilities; `secretStored` says whether a credential exists. */
  readonly accounts: () => Effect.Effect<AccountView[]>
  /** Read messages from one account. Fails when the account is not readable by the agent. */
  readonly read: (input: ReadInput) => Effect.Effect<Message[], EmailError | TransportError>
  /** Send one message from one account, enforcing write capability, the send allowlist and the daily quota. */
  readonly send: (input: SendInput) => Effect.Effect<void, EmailError | TransportError>
  /** Store or replace the app-password credential for an account. */
  readonly setSecret: (input: { account: string; password: string }) => Effect.Effect<void, EmailError>
  /** Remove every stored credential for an account; returns whether anything was removed. */
  readonly clearSecret: (input: { account: string }) => Effect.Effect<boolean, EmailError>
  /** Connect + auth probe per account (or one); capability-independent user diagnostic. */
  readonly test: (input: { account?: string }) => Effect.Effect<Email.TestResultView[], EmailError>
  /** Start an OAuth device-flow sign-in for an oauth account; the polling fiber stores the tokens. */
  readonly oauthSignIn: (input: { account: string }) => Effect.Effect<Email.OAuthStatusView, EmailError>
  /** Current OAuth sign-in state for one account. */
  readonly oauthStatus: (input: { account: string }) => Effect.Effect<Email.OAuthStatusView, EmailError>
  /** Watcher state per trigger-enabled account: last poll, last uid seen, delivered count. */
  readonly watcherStatus: () => Effect.Effect<WatcherView[]>
}

const DEFAULT_POLL_MS = 60_000
const TICK_MS = 15_000
/** Uid-based freshness needs a window: it bounds the first poll after downtime and a UIDVALIDITY
 *  reset, and keeps the per-poll search cheap on large mailboxes. */
const LOOKBACK_MS = 48 * 60 * 60 * 1000
/** Per folder per poll cap; a burst beyond it drains on later polls as the watermark advances. */
const WATCH_LIMIT = 200
/** Lines one trigger steer lists; the remainder is summarised as "...and N more". */
const DELIVER_LINE_CAP = 50
/** How long a Google browser sign-in waits for the loopback callback. */
const GOOGLE_SIGNIN_TIMEOUT_MS = 5 * 60 * 1000

/** Read the email config block off the merged central config entries, newest layer first. */
const emailConfig = (entries: readonly Entry[]): Email.Accounts | undefined => {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    const accounts = entry && "info" in entry ? entry.info.email?.accounts : undefined
    if (accounts && Object.keys(accounts).length > 0) return accounts
  }
  return undefined
}

const quotaKey = (account: string, day: string) => `email:quota:${account}:${day}`
const watchKey = (account: string) => `email:watch:${account}`

const today = () => new Date().toISOString().slice(0, 10)

/** The message a caught cause carries, for watcher state. Tagged errors keep their text in `reason`. */
export const causeMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause)
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object" && "reason" in error && typeof error.reason === "string") return error.reason
  return String(error)
}

/** Mutable watcher bookkeeping; `resumed` tracks whether the KV seed already ran for this account. */
interface WatchState {
  account: string
  pollMs: number
  lastPollAt: number | undefined
  error: string | undefined
  folders: Record<string, FolderState>
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const credentials = yield* Credential.Service
    const kv = yield* KV.Service
    const sessions = yield* Session.Service
    const scope = yield* Effect.scope

    const resolved = Effect.map(config.entries(), (entries) => resolveAll(emailConfig(entries)))

    const secretFor = (account: Resolved): Effect.Effect<EmailSecret, EmailError> => {
      if (account.auth === "bridge") return Effect.succeed({ type: "none" } satisfies EmailSecret)
      if (account.auth === "oauth") {
        const integrationID = credentialID(account.key) as Integration.ID
        return credentials
          .list(integrationID)
          .pipe(
            Effect.flatMap((infos) => {
              const stored = infos.find((info) => info.value.type === "oauth")
              if (!stored)
                return Effect.fail(
                  new EmailError({ reason: `account "${account.key}" has no OAuth tokens yet; sign in from /email` }),
                )
              // The store's flock'd refresh keeps concurrent readers on one exchange.
              return credentials
                .refresh(stored.id, {
                  stale: (current, now) => Credential.expiring(current, now),
                  refresh: (current) =>
                    refreshTokens(flowOf(account.provider), account.clientId ?? "", current.refresh, account.scope).pipe(
                      Effect.map((tokens) => ({
                        type: "oauth" as const,
                        methodID: current.methodID,
                        refresh: tokens.refreshToken ?? current.refresh,
                        access: tokens.accessToken,
                        expires: tokens.expiresAt,
                      })),
                    ),
                })
                .pipe(
                  Effect.catchCause((cause) =>
                    Cause.hasInterruptsOnly(cause)
                      ? Effect.interrupt
                      : Effect.fail(new EmailError({ reason: causeMessage(cause) })),
                  ),
                  Effect.flatMap((value) =>
                    value
                      ? Effect.succeed({ type: "oauth", accessToken: value.access } satisfies EmailSecret)
                      : Effect.fail(new EmailError({ reason: `account "${account.key}" lost its OAuth credential` })),
                  ),
                )
            }),
          )
      }
      return credentials
        .list(credentialID(account.key) as Integration.ID)
        .pipe(
          Effect.map((infos) => {
            for (const info of infos)
              if (info.value.type === "key") return { type: "app-password", password: info.value.key } satisfies EmailSecret
            return undefined
          }),
          Effect.flatMap((secret) =>
            secret === undefined
              ? Effect.fail(new EmailError({ reason: `account "${account.key}" needs an app password; store one first` }))
              : Effect.succeed(secret),
          ),
        )
    }

    const hasSecret = (account: Resolved) =>
      account.auth === "app-password"
        ? credentials
            .list(credentialID(account.key) as Integration.ID)
            .pipe(
              Effect.map((infos) => infos.some((info) => info.value.type === "key")),
              Effect.orElseSucceed(() => false),
            )
        : Effect.succeed(true)

    const sentToday = (account: string) =>
      kv
        .get(quotaKey(account, today()))
        .pipe(
          Effect.map((value) => (typeof value === "number" ? value : 0)),
          Effect.orElseSucceed(() => 0),
        )

    const read: (input: ReadInput) => Effect.Effect<Message[], EmailError | TransportError> = Effect.fnUntraced(
      function* (input: ReadInput) {
      const accounts = yield* resolved
      const account = accounts[input.account]
      if (!account) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      if (!account.capabilities.read)
        return yield* Effect.fail(new EmailError({ reason: `account "${account.key}" is read-blocked for the agent` }))
      const secret = yield* secretFor(account)
      const fetched = yield* fetchMessages(account, secret, {
        folder: input.folder,
        limit: input.limit,
        query: { unseen: input.unseen, from: input.from, subject: input.subject },
      })
      return fetched.messages
    })

    const send: (input: SendInput) => Effect.Effect<void, EmailError | TransportError> = Effect.fnUntraced(
      function* (input: SendInput) {
      const accounts = yield* resolved
      const account = accounts[input.account]
      if (!account) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      const recipients = normalizeRecipients([...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])])
      yield* checkSend(account, recipients, yield* sentToday(account.key))
      const secret = yield* secretFor(account)
      yield* sendMail(account, secret, {
        to: normalizeRecipients(input.to),
        ...(input.cc && { cc: normalizeRecipients(input.cc) }),
        ...(input.bcc && { bcc: normalizeRecipients(input.bcc) }),
        subject: input.subject,
        text: input.text,
        ...(input.html && { html: input.html }),
      })
      // Only count a send that actually left; a refused one never gets here.
      yield* kv
        .set(quotaKey(account.key, today()), (yield* sentToday(account.key)) + 1)
        .pipe(Effect.orElseSucceed(() => undefined))
    })

    const setSecret = Effect.fnUntraced(function* (input: { account: string; password: string }) {
      const accounts = yield* resolved
      if (!accounts[input.account]) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      const integrationID = credentialID(input.account) as Integration.ID
      const existing = yield* credentials.list(integrationID)
      if (existing.length > 0) yield* credentials.update(existing[0].id, { value: { type: "key", key: input.password } })
      else
        yield* credentials.create({
          integrationID,
          value: { type: "key", key: input.password },
          label: `email ${input.account}`,
          activate: true,
        })
    })

    const clearSecret = Effect.fnUntraced(function* (input: { account: string }) {
      const accounts = yield* resolved
      if (!accounts[input.account]) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      const existing = yield* credentials.list(credentialID(input.account) as Integration.ID)
      yield* Effect.forEach(existing, (info) => credentials.remove(info.id), { discard: true })
      return existing.length > 0
    })

    // One probe pair per account: a failed secret lookup marks both sides with its reason.
    const testOne = (account: Resolved): Effect.Effect<Email.TestResultView, never> =>
      Effect.gen(function* () {
        const secretProbe = yield* secretFor(account).pipe(
          Effect.map((secret) => ({ secret, reason: undefined as string | undefined })),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeed({ secret: undefined, reason: causeMessage(cause) }),
          ),
        )
        const probe = <A>(effect: Effect.Effect<A, TransportError>) =>
          effect.pipe(
            Effect.as({ status: "ok" as const, error: undefined as string | undefined }),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.succeed({ status: "failed" as const, error: causeMessage(cause) }),
            ),
          )
        const imap = secretProbe.secret ? yield* probe(testImap(account, secretProbe.secret)) : { status: "failed" as const, error: secretProbe.reason }
        const smtp = secretProbe.secret ? yield* probe(testSmtp(account, secretProbe.secret)) : { status: "failed" as const, error: secretProbe.reason }
        return {
          account: account.key,
          imap: imap.status,
          ...(imap.error !== undefined && { imapError: imap.error }),
          smtp: smtp.status,
          ...(smtp.error !== undefined && { smtpError: smtp.error }),
        }
      })

    const test = Effect.fnUntraced(function* (input: { account?: string }) {
      const accounts = yield* resolved
      if (input.account !== undefined && accounts[input.account] === undefined)
        return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      const targets = input.account !== undefined ? [accounts[input.account]] : Object.values(accounts)
      return yield* Effect.forEach(targets, testOne, { concurrency: 4 })
    })

    // OAuth device-flow sign-in state per account; the polling fiber stores the tokens on success.
    const oauthStates = new Map<string, Email.OAuthStatusView & { deviceCode?: string; interval?: number; deadline?: number }>()

    const oauthView = (
      state: Email.OAuthStatusView & { deviceCode?: string; interval?: number; deadline?: number },
    ): Email.OAuthStatusView => ({
      account: state.account,
      state: state.state,
      ...(state.userCode !== undefined && { userCode: state.userCode }),
      ...(state.verificationUri !== undefined && { verificationUri: state.verificationUri }),
      ...(state.error !== undefined && { error: state.error }),
    })

    const storeOAuthTokens = (accountKey: string, tokens: OAuthTokens) =>
      Effect.gen(function* () {
        const integrationID = credentialID(accountKey) as Integration.ID
        const existing = yield* credentials.list(integrationID)
        const value = {
          type: "oauth" as const,
          methodID: "email:oauth" as Integration.MethodID,
          refresh: tokens.refreshToken ?? "",
          access: tokens.accessToken,
          expires: tokens.expiresAt,
        }
        if (existing.length > 0) yield* credentials.update(existing[0].id, { value })
        else yield* credentials.create({ integrationID, value, label: `email ${accountKey} oauth`, activate: true })
        yield* Effect.sync(() => {
          oauthStates.set(accountKey, { account: accountKey, state: "authorized" })
        })
      })

    // Best-effort browser launch for the Google flow; the manager shows the URL regardless.
    const openBrowser = (url: string) =>
      Effect.try({
        try: () => {
          const command =
            process.platform === "darwin"
              ? ["open", url]
              : process.platform === "win32"
                ? ["cmd", "/c", "start", "", url]
                : ["xdg-open", url]
          Bun.spawn(command, { stdout: "ignore", stderr: "ignore", stdin: "ignore" }).unref()
        },
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined))

    const oauthSignIn = Effect.fnUntraced(function* (input: { account: string }) {
      const accounts = yield* resolved
      const account = accounts[input.account]
      if (!account) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      if (account.auth !== "oauth")
        return yield* Effect.fail(
          new EmailError({ reason: `account "${account.key}" uses ${account.auth} auth; OAuth sign-in applies to oauth accounts` }),
        )
      if (!account.clientId)
        return yield* Effect.fail(
          new EmailError({
            reason:
              flowOf(account.provider) === "google"
                ? `account "${account.key}" needs an OAuth client id — create a Desktop app client at console.cloud.google.com/apis/credentials and set clientId on the account record`
                : `account "${account.key}" needs an OAuth client id — register a free app at portal.azure.com and set clientId on the account record`,
          }),
        )

      const existing = oauthStates.get(account.key)
      if (existing?.state === "pending" && existing.deadline !== undefined && Date.now() < existing.deadline)
        return oauthView(existing)

      if (flowOf(account.provider) === "google") {
        // Google's installed-app flow: PKCE + a loopback redirect; the browser consent lands here.
        const pair = yield* pkcePair()
        const state = crypto.randomUUID()
        const server = yield* startCallbackServer(state, GOOGLE_SIGNIN_TIMEOUT_MS)
        const redirectUri = `http://127.0.0.1:${server.port}`
        const url = googleAuthUrl(account.clientId, account.scope ?? "", redirectUri, state, pair.challenge)
        const pending: Email.OAuthStatusView & { deadline?: number } = {
          account: account.key,
          state: "pending",
          verificationUri: url,
          deadline: Date.now() + GOOGLE_SIGNIN_TIMEOUT_MS,
        }
        oauthStates.set(account.key, pending)
        yield* openBrowser(url)
        const clientId = account.clientId
        const flow = server.code.pipe(
          Effect.flatMap((code) => exchangeGoogleCode(clientId, code, pair.verifier, redirectUri)),
          Effect.flatMap((tokens) => storeOAuthTokens(account.key, tokens)),
          Effect.ensuring(server.stop),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.sync(() => {
                  const reason = causeMessage(cause)
                  oauthStates.set(account.key, {
                    account: account.key,
                    state: reason.includes("expired") ? "expired" : "error",
                    error: reason,
                  })
                }),
          ),
        )
        yield* flow.pipe(Effect.forkIn(scope))
        return oauthView(pending)
      }

      const code = yield* requestDeviceCode(account.clientId, account.scope ?? "")
      const pending: Email.OAuthStatusView & { deviceCode?: string; interval?: number; deadline?: number } = {
        account: account.key,
        state: "pending",
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        deviceCode: code.deviceCode,
        interval: code.interval,
        deadline: Date.now() + code.expiresIn * 1000,
      }
      oauthStates.set(account.key, pending)
      const clientId = account.clientId
      const poll = pollDeviceToken(clientId, code.deviceCode, code.interval).pipe(
        Effect.flatMap((tokens) => storeOAuthTokens(account.key, tokens)),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.sync(() => {
                const reason = causeMessage(cause)
                oauthStates.set(account.key, {
                  account: account.key,
                  state: reason.includes("expired") ? "expired" : "error",
                  error: reason,
                })
              }),
        ),
      )
      yield* poll.pipe(Effect.forkIn(scope))
      return oauthView(pending)
    })

    const oauthStatus = Effect.fnUntraced(function* (input: { account: string }) {
      const accounts = yield* resolved
      if (!accounts[input.account]) return yield* Effect.fail(new EmailError({ reason: `unknown account "${input.account}"` }))
      const state = oauthStates.get(input.account)
      return state === undefined ? ({ account: input.account, state: "idle" } satisfies Email.OAuthStatusView) : oauthView(state)
    })

    // Watcher state: per-folder uid watermarks, mirrored to KV so a restart resumes instead of
    // re-delivering. UIDs belong to one mailbox, so every folder tracks its own watermark and
    // UIDVALIDITY — a busy INBOX can never mask new mail in another folder.
    const watchers = new Map<string, WatchState>()
    const resumed = new Set<string>()

    const watch: (account: Resolved) => Effect.Effect<void> = Effect.fnUntraced(function* (account: Resolved) {
      const state: WatchState = watchers.get(account.key) ?? {
        account: account.key,
        pollMs: account.trigger?.pollMs ?? DEFAULT_POLL_MS,
        lastPollAt: undefined,
        error: undefined,
        folders: {},
      }
      state.pollMs = account.trigger?.pollMs ?? DEFAULT_POLL_MS
      if (!resumed.has(account.key)) {
        resumed.add(account.key)
        const stored = yield* kv
          .get(watchKey(account.key))
          .pipe(Effect.orElseSucceed(() => undefined))
        state.folders = migrateStored(stored)
      }
      watchers.set(account.key, state)

      const now = Date.now()
      if (state.lastPollAt !== undefined && now - state.lastPollAt < state.pollMs) return
      state.lastPollAt = now

      const configured = account.trigger?.folders?.filter((folder) => folder.trim())
      const folders = configured && configured.length > 0 ? configured : ["INBOX"]
      const since = new Date(now - LOOKBACK_MS)
      // Watermarks roll back when delivery fails, so mail is never marked seen without reaching a session.
      const before = structuredClone(state.folders)
      const errors: string[] = []
      const fresh: { folder: string; messages: readonly Message[] }[] = []
      yield* Effect.forEach(
        folders,
        (folder) =>
          Effect.gen(function* () {
            const secret = yield* secretFor(account)
            const fetched = yield* fetchMessages(account, secret, { folder, limit: WATCH_LIMIT, query: { since } })
            const advanced = advance(
              state.folders[folder] ?? { uidValidity: null, lastUid: 0, delivered: 0 },
              fetched.uidValidity,
              fetched.messages.map((message) => message.uid),
            )
            state.folders[folder] = advanced.state
            if (advanced.fresh.length > 0) {
              const uids = new Set(advanced.fresh)
              fresh.push({ folder, messages: fetched.messages.filter((message) => uids.has(message.uid)) })
            }
          }).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.sync(() => {
                    errors.push(causeMessage(cause))
                  }),
            ),
          ),
        { discard: true },
      )
      if (fresh.length > 0)
        yield* deliver(account, fresh).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.sync(() => {
                  state.folders = structuredClone(before)
                  errors.push(`delivery: ${causeMessage(cause)}`)
                }),
          ),
        )
      state.error = errors.length > 0 ? errors.join("; ") : undefined
      yield* kv
        .set(watchKey(account.key), { folders: state.folders })
        .pipe(Effect.orElseSucceed(() => undefined))
    })

    // An explicit session target wins; an agent target resolves to the newest session running that
    // agent (the session ListFilter has no agent field, so the newest page is scanned client-side).
    const resolveTarget = Effect.fnUntraced(function* (target: { readonly sessionID?: string; readonly agent?: string }) {
      if (target.sessionID) return target.sessionID as SessionSchema.ID
      if (target.agent) {
        const listed = yield* sessions.list({ order: "desc", limit: 200 }).pipe(Effect.orElseSucceed(() => undefined))
        const match = listed?.data.find((session) => session.agent === target.agent)
        if (match) return match.id
      }
      return undefined
    })

    // Delivery: one synthetic steer per account per poll, aggregating every folder's fresh mail so
    // the session decides what to do; the raw bodies stay one `email read` call away.
    const deliver: (account: Resolved, entries: readonly { folder: string; messages: readonly Message[] }[]) => Effect.Effect<void, EmailError> = Effect.fnUntraced(
      function* (account: Resolved, entries: readonly { folder: string; messages: readonly Message[] }[]) {
        const target = account.trigger?.target
        if (!target) return
        const sessionID = yield* resolveTarget(target)
        if (sessionID === undefined)
          return yield* Effect.fail(
            new EmailError({
              reason: target.agent
                ? `no session running agent "${target.agent}" among the newest 200 sessions`
                : "trigger target could not be resolved",
            }),
          )
        const count = entries.reduce((total, entry) => total + entry.messages.length, 0)
        const lines = entries
          .flatMap((entry) =>
            entry.messages.map(
              (message) => `- [${entry.folder} uid ${message.uid}] ${message.from} — ${message.subject || "(no subject)"}`,
            ),
          )
          .slice(0, DELIVER_LINE_CAP)
        const hidden = count - lines.length
        const text = [
          `New mail on account "${account.label}" (${count} message${count === 1 ? "" : "s"}):`,
          ...lines,
          ...(hidden > 0 ? [`...and ${hidden} more — use the email tool to read`] : []),
          "Use the email tool to read or act on these.",
        ].join("\n")
        yield* sessions
          .synthetic({
            sessionID,
            text,
            description: `email trigger: ${account.label}`,
            delivery: "steer",
            metadata: { source: "email", email: { account: account.key, count } },
          })
          .pipe(Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.die(new Error(causeMessage(cause))))))
      },
    )

    // One polling loop per process; the config watcher hot-reloads account changes into `resolved`.
    const loop: Effect.Effect<void> = Effect.gen(function* () {
      const accounts = yield* resolved
      const enabled = Object.values(accounts).filter((account) => account.capabilities.trigger && account.trigger)
      const seen = new Set(enabled.map((account) => account.key))
      for (const key of watchers.keys()) if (!seen.has(key)) watchers.delete(key)
      yield* Effect.forEach(enabled, watch, { discard: true })
    }).pipe(Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.void)))
    yield* loop.pipe(Effect.repeat(Schedule.spaced(TICK_MS)), Effect.forkScoped)

    return Service.of({
      accounts: () =>
        Effect.gen(function* () {
          const accounts = yield* resolved
          return yield* Effect.forEach(Object.values(accounts), (account) =>
            Effect.map(hasSecret(account), (secretStored) => ({
              key: account.key,
              label: account.label,
              provider: account.provider,
              auth: account.auth,
              username: account.username,
              capabilities: account.capabilities,
              allowances: account.allowances,
              trigger: account.capabilities.trigger && account.trigger !== undefined,
              secretStored,
            })),
          )
        }),
      read,
      send,
      setSecret,
      clearSecret,
      test,
      oauthSignIn,
      oauthStatus,
      watcherStatus: () =>
        Effect.sync(() =>
          [...watchers.values()].map((state) => ({
            account: state.account,
            pollMs: state.pollMs,
            lastPollAt: state.lastPollAt,
            error: state.error,
            folders: Object.entries(state.folders)
              .map(([name, folder]) => ({ name, lastUid: folder.lastUid, uidValidity: folder.uidValidity, delivered: folder.delivered }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          })),
        ),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Config.node, Credential.node, KV.node, Session.node],
})