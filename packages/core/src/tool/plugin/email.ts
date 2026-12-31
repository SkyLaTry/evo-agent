export * as EmailTool from "./email.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Environment } from "../../environment/index.js"
import { EmailService } from "../../email/service.js"

export const name = "email"

const Input = Schema.Struct({
  action: Schema.Literals(["accounts", "read", "send", "watch"])
    .annotate({ description: "What to do: list accounts and capabilities, read mail, send mail, or watcher status. Credentials are never model input; app passwords and OAuth tokens are entered by the user in /email and read from the credential store." }),
  account: Schema.optional(Schema.String).annotate({ description: "Account key from email accounts." }),
  folder: Schema.optional(Schema.String).annotate({ description: "Mail folder for read; default INBOX." }),
  limit: Schema.optional(Schema.Int).annotate({ description: "Max messages for read; default 20." }),
  unseen: Schema.optional(Schema.Boolean).annotate({ description: "Read only unseen messages." }),
  from: Schema.optional(Schema.String).annotate({ description: "Filter read by sender substring." }),
  subject: Schema.optional(Schema.String).annotate({ description: "Read: filter by subject substring. Send: the message subject." }),
  to: Schema.optional(Schema.Array(Schema.String)).annotate({ description: "Recipients for send." }),
  cc: Schema.optional(Schema.Array(Schema.String)).annotate({ description: "CC recipients for send." }),
  bcc: Schema.optional(Schema.Array(Schema.String)).annotate({ description: "BCC recipients for send." }),
  body: Schema.optional(Schema.String).annotate({ description: "Plain-text body for send." }),
  html: Schema.optional(Schema.String).annotate({ description: "HTML body for send." }),
})

const description = [
  "Read and send email from the accounts connected on this machine. Each account carries user-controlled capabilities (read/write/trigger) and send allowances (recipient allowlist, daily quota); the tool enforces them and cannot be talked past.",
  "Use action=accounts first to see what is connected and what each account allows.",
  "App passwords and OAuth tokens are entered by the user in /email and read from the credential store: the model never handles a credential. Capabilities and allowances live in the central config and are only changed by the user there.",
].join(" ")

const Output = Schema.String

export const Plugin = {
  id: "opencode.tool.email",
  effect: Effect.fn("EmailTool.Plugin")(function* (ctx: Context) {
    // Email accounts are a machine-level integration tied to the server Location, so the tool and
    // its trigger watcher stay out of confined workspace environments (same gate as automations).
    const environment = yield* Environment.Service
    if (environment.id !== Environment.localID) return

    const email = yield* EmailService.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          description,
          input: Input,
          output: Output,
          execute: (input, _context) =>
            Effect.gen(function* () {
              const fail = (message: string) => new ToolFailure({ message })
              if (input.action === "accounts") {
                const accounts = yield* email.accounts()
                if (accounts.length === 0)
                  return { output: "No email accounts are configured. Add one under email.accounts in the config (e.g. ~/.config/evo/opencode.json) with capabilities and allowances." }
                const lines = accounts.map((account) => {
                  const caps = [
                    account.capabilities.read ? "read" : "no-read",
                    account.capabilities.write ? "write" : "no-write",
                    account.capabilities.trigger ? "trigger" : "no-trigger",
                  ].join(", ")
                  const allowances = [
                    account.allowances.sendAllowlist ? `allowlist:${account.allowances.sendAllowlist.length}` : undefined,
                    account.allowances.maxPerDay !== undefined ? `max/day:${account.allowances.maxPerDay}` : undefined,
                  ]
                    .filter((entry): entry is string => entry !== undefined)
                    .join(", ")
                  const secret = account.auth === "app-password" ? (account.secretStored ? "secret:stored" : "secret:MISSING") : `auth:${account.auth}`
                  return `- ${account.key} (${account.label}) [${account.provider}] user:${account.username} — ${caps}${allowances ? ` — ${allowances}` : ""} — ${secret}`
                })
                return { output: `Email accounts:\n${lines.join("\n")}` }
              }
              if (input.action === "read") {
                if (!input.account) return yield* fail("read needs an account key from email accounts")
                const messages = yield* email
                  .read({
                    account: input.account,
                    ...(input.folder && { folder: input.folder }),
                    ...(input.limit && { limit: input.limit }),
                    ...(input.unseen && { unseen: true }),
                    ...(input.from && { from: input.from }),
                    ...(input.subject && { subject: input.subject }),
                  })
                  .pipe(
                    Effect.catchTags({
                      "Email.Error": (error) => Effect.fail(fail(error.reason)),
                      "Email.TransportError": (error) => Effect.fail(fail(error.reason)),
                    }),
                  )
                if (messages.length === 0) return { output: "No messages matched." }
                const lines = messages.map(
                  (message) =>
                    `[uid ${message.uid}] ${message.seen ? "" : "UNSEEN "}${message.from} — ${message.subject || "(no subject)"}\n${message.date}\n${message.snippet}`,
                )
                return { output: lines.join("\n---\n") }
              }
              if (input.action === "send") {
                if (!input.account) return yield* fail("send needs an account key from email accounts")
                if (!input.to?.length) return yield* fail("send needs at least one recipient")
                if (!input.body) return yield* fail("send needs a body")
                yield* email
                  .send({
                    account: input.account,
                    to: input.to,
                    ...(input.cc && { cc: input.cc }),
                    ...(input.bcc && { bcc: input.bcc }),
                    subject: input.subject ?? "",
                    text: input.body,
                    ...(input.html && { html: input.html }),
                  })
                  .pipe(
                    Effect.catchTags({
                      "Email.Error": (error) => Effect.fail(fail(error.reason)),
                      "Email.TransportError": (error) => Effect.fail(fail(error.reason)),
                    }),
                  )
                return { output: "Sent." }
              }
              const status = yield* email.watcherStatus()
              if (status.length === 0) return { output: "No trigger-enabled accounts; the watcher is idle." }
              return {
                output: status
                  .map((entry) => {
                    const head = `- ${entry.account}: poll ${Math.round(entry.pollMs / 1000)}s, last poll ${
                      entry.lastPollAt ? new Date(entry.lastPollAt).toISOString() : "never"
                    }${entry.error ? `, error: ${entry.error}` : ""}`
                    if (entry.folders.length === 0) return head
                    const folders = entry.folders
                      .map((folder) => `  - ${folder.name}: last uid ${folder.lastUid}, delivered ${folder.delivered}`)
                      .join("\n")
                    return `${head}\n${folders}`
                  })
                  .join("\n"),
              }
            }),
        }),
      )
  }),
}