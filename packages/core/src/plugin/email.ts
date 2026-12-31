export * as EmailPlugin from "./email.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Email as EmailContract } from "@opencode/schema/email"
import { Cause, Effect } from "effect"
import { Environment } from "../environment/index.js"
import { EmailService } from "../email/service.js"

export const Plugin = define({
  id: "evo.email",
  effect: Effect.fn("EmailRpcPlugin")(function* (ctx) {
    // Email accounts and their secrets are machine-level, like automations: the RPC stays out of
    // confined workspace environments so a sandboxed subagent never runs its own watcher.
    const environment = yield* Environment.Service
    if (environment.id !== Environment.localID) return

    const email = yield* EmailService.Service
    // Typed refusals become the declared "email.refused" error; interruptions pass through.
    const reason = (cause: Cause.Cause<unknown>) => EmailService.causeMessage(cause)

    yield* ctx.rpc.register(EmailContract.Definition, {
      secrets: () =>
        Effect.map(
          email.accounts(),
          (accounts) => ({
            accounts: accounts.map((account) => ({ account: account.key, auth: account.auth, stored: account.secretStored })),
          }),
        ),
      test: (input, context) =>
        email
          .test(input)
          .pipe(
            Effect.map((results) => ({ results })),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(context.error("email.refused", reason(cause), { message: reason(cause) })),
            ),
          ),
      setSecret: (input, context) =>
        email
          .setSecret({ account: input.account, password: input.password })
          .pipe(
            Effect.as({ stored: true }),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(context.error("email.refused", reason(cause), { message: reason(cause) })),
            ),
          ),
      clearSecret: (input, context) =>
        email
          .clearSecret({ account: input.account })
          .pipe(
            Effect.map((removed) => ({ removed })),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(context.error("email.refused", reason(cause), { message: reason(cause) })),
            ),
          ),
      oauthStart: (input, context) =>
        email
          .oauthSignIn({ account: input.account })
          .pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(context.error("email.refused", reason(cause), { message: reason(cause) })),
            ),
          ),
      oauthStatus: (input, context) =>
        email
          .oauthStatus({ account: input.account })
          .pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(context.error("email.refused", reason(cause), { message: reason(cause) })),
            ),
          ),
    }).pipe(Effect.orDie)
  }),
})