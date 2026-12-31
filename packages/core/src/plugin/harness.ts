export * as HarnessPlugin from "./harness.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Harness as HarnessContract } from "@opencode/schema/harness"
import { Effect, Option, Schema, Scope, Stream } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import path from "node:path"
import { Harness, KINDS } from "../harness.js"
import { Session } from "../session.js"

const MAX_EDITS = 12
const OVERVIEW_CHARS = 400

const TuiSettings = Schema.Struct({
  harness: Schema.optional(
    Schema.Struct({
      auto: Schema.optional(Schema.Boolean),
      interval: Schema.optional(Schema.Int),
      scope: Schema.optional(Harness.Scope),
    }),
  ),
})
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(TuiSettings))
const Review = Schema.Struct({
  shouldRefine: Schema.Boolean,
  rationale: Schema.optional(Schema.String),
  instructions: Schema.optional(Schema.String),
})

export function extractJson(text: string): unknown {
  const start = text.indexOf("{")
  if (start === -1) return
  let depth = 0
  let string = false
  let escaped = false
  for (let index = start; index < text.length; index++) {
    const char = text[index]!
    if (string) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') string = false
      continue
    }
    if (char === '"') {
      string = true
      continue
    }
    if (char === "{") depth++
    if (char !== "}") continue
    depth--
    if (depth !== 0) continue
    try {
      return JSON.parse(text.slice(start, index + 1))
    } catch {
      return
    }
  }
}

/** A proposal from model text, forced into the requested scope. Auto passes require a reason per edit. */
export function parseProposal(
  text: string,
  scope: Harness.Scope,
  options?: { requireReasons?: boolean },
): Harness.Proposal | undefined {
  const decoded = Option.getOrUndefined(Schema.decodeUnknownOption(HarnessContract.ProposalDraft)(extractJson(text)))
  if (!decoded || decoded.edits.length > MAX_EDITS) return
  if (options?.requireReasons && decoded.edits.some((edit) => !edit.reason?.trim())) return
  return { ...decoded, scope }
}

export function parseReview(text: string) {
  return Option.getOrUndefined(Schema.decodeUnknownOption(Review)(extractJson(text)))
}

/**
 * Re-enforces the proposal limits `parseProposal` checked at propose time,
 * so a caller cannot bypass them by sending a proposal straight to apply.
 * Returns the rejection reason, or undefined when the proposal is applyable.
 */
export function applyProposalError(proposal: Harness.Proposal): string | undefined {
  if (proposal.edits.length > MAX_EDITS) return `Proposal has more than ${MAX_EDITS} edits.`
  if (proposal.edits.some((edit) => !edit.reason?.trim())) return "Every edit needs a reason."
  return undefined
}

/** Whether a checkpoint is due: the configured step interval or a compaction since the last review. */
export function autoRefineDue(input: {
  steps: number
  compacted: boolean
  settings: { auto: boolean; interval: number }
}) {
  return input.settings.auto && (input.compacted || input.steps >= input.settings.interval)
}

/**
 * The proposal model's view of the harness. Entries are named by their raw
 * `entry.id`, never the merged key: a local entry colliding with a global id
 * is keyed `local:<id>` in the merged view, but edits apply against the scope
 * file's raw keys — showing the merged key here would invite an edit id that
 * can never resolve. The `(scope)` marker carries the distinction instead.
 */
export const overview = (state: Harness.Merged) =>
  KINDS.flatMap((kind) =>
    Object.entries(state.entries[kind]).map(
      ([id, entry]) =>
        `- [${entry.id ?? id}] ${kind} (${entry.scope}) ${entry.title}: ${entry.content.replace(/\s+/g, " ").slice(0, OVERVIEW_CHARS)}`,
    ),
  ).join("\n") || "(empty)"

const reviewPrompt = (state: Harness.Merged) =>
  [
    "You are EVO's automatic refine review gate.",
    "Decide whether this checkpoint should refine the continual harness. Approve only when the trajectory has evidence useful to future turns: a repeated failure, a durable preference or correction, a reusable procedure, a delegation role, or a harness entry proven stale or wrong.",
    "Reject one-off noise, unsupported hypotheses and transient tool output.",
    'Return JSON only: {"shouldRefine":true|false,"rationale":"short reason","instructions":"optional concise instructions for the refine pass"}',
    "<current_harness>",
    overview(state),
    "</current_harness>",
  ].join("\n")

export function proposalPrompt(
  state: Harness.Merged,
  input: { scope: Harness.Scope; instructions?: string },
) {
  const scope =
    input.scope === "global"
      ? "Scope: global. Only propose stable cross-session lessons, durable user preferences, reusable skills/subagents, or explicitly project-qualified facts. Do not persist session-only progress or temporary blockers."
      : "Scope: local. Prefer session-specific progress, blockers, coordination notes and project facts that are not clearly reusable. Global entries are read-only context: do not update or delete them; create a local override instead."
  return [
    "You are EVO's /refine continual-harness planner.",
    "Turn this trajectory into a few precise, evidence-backed edits of the persistent harness. Use the conversation above as evidence; do not invent facts.",
    "",
    "Entry kinds:",
    "- prompt: a narrow behavioural note or policy addendum.",
    "- memory: a durable fact, preference, decision or correction.",
    "- skill: a repeatable procedure, written as a short usable instruction.",
    "- subagent: a reusable delegation role with purpose and when to use it.",
    "",
    scope,
    "",
    "<current_harness>",
    overview(state),
    "</current_harness>",
    "",
    input.instructions ? `User instructions for this pass: ${input.instructions}` : "User instructions: none; decide from the conversation.",
    "",
    "Rules:",
    "- Prefer the smallest edit. Update or delete stale entries instead of duplicating them.",
    "- Every edit needs a reason grounded in the conversation.",
    `- At most ${MAX_EDITS} edits. If nothing is justified, return an empty edits array.`,
    "- Never edit source code; this pass changes the harness only.",
    "",
    "Return JSON only, with this exact shape:",
    '{"summary":"one sentence","rationale":"why these edits are justified","expectedOutcome":"what improves and how to validate it","edits":[{"action":"create|update|delete","kind":"prompt|memory|skill|subagent","id":"required for update/delete","title":"required for create/update","content":"required for create/update","reason":"evidence for this edit"}]}',
  ].join("\n")
}

export const Plugin = define({
  id: "evo.harness",
  effect: Effect.fn("HarnessPlugin")(function* (ctx) {
    const harness = yield* Harness.Service
    const scope = yield* Scope.Scope
    const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

    // The auto-refine switches are TUI-local like the other EVO preferences.
    const settings = Effect.gen(function* () {
      const fs = Option.getOrUndefined(yield* Effect.serviceOption(FSUtil.Service))
      const global = Option.getOrUndefined(yield* Effect.serviceOption(Global.Service))
      if (!fs || !global) return { auto: false, interval: 10, scope: "local" as Harness.Scope }
      const directory = process.env.OPENCODE_CONFIG_DIR ?? global.config
      const text =
        (yield* fs
          .readFileStringSafe(path.join(directory, "cli.json"))
          .pipe(Effect.orElseSucceed(() => undefined))) ?? ""
      const value = Option.getOrUndefined(decodeSettings(text))
      return {
        auto: value?.harness?.auto === true,
        interval: Math.max(1, value?.harness?.interval ?? 10),
        scope: value?.harness?.scope === "global" ? ("global" as const) : ("local" as const),
      }
    })

    const propose = (sessionID: string, scope: Harness.Scope, instructions?: string) =>
      Effect.gen(function* () {
        const state = yield* harness.load(sessionID)
        const baseline = yield* harness.digest(scope, sessionID)
        const result = yield* ctx.session.generate({
          sessionID: Session.ID.make(sessionID),
          prompt: proposalPrompt(state, { scope, instructions }),
        })
        const proposal = parseProposal(result.text, scope, { requireReasons: true })
        if (!proposal) return
        return { proposal, baseline }
      })

    // Stamp the applied refinement into session metadata so the TUI can toast
    // it (manual and auto alike). Best-effort: a failed stamp never fails the
    // apply; the /harness history stays the source of truth.
    const stampRefined = (sessionID: string, refinement: Harness.Refinement) =>
      ctx.session
        .get({ sessionID: Session.ID.make(sessionID) })
        .pipe(
          Effect.flatMap((session) =>
            ctx.session.update({
              sessionID: Session.ID.make(sessionID),
              metadata: {
                ...(session.metadata ?? {}),
                "evo.harness.refined": {
                  id: refinement.id,
                  ...(refinement.summary === undefined ? {} : { summary: refinement.summary }),
                  editCount: refinement.edits.length,
                  ...(refinement.scope === undefined ? {} : { scope: refinement.scope }),
                  trigger: refinement.trigger,
                },
              },
            }),
          ),
          Effect.as(refinement),
          Effect.catch(() => Effect.succeed(refinement)),
          Effect.catchDefect((defect) =>
            Effect.logWarning("harness refine stamp failed", { sessionID, defect }).pipe(Effect.as(refinement)),
          ),
        )

    const activity = new Map<string, { steps: number; compacted: boolean; running: boolean }>()
    const track = (sessionID: string) => {
      const current = activity.get(sessionID)
      if (current) return current
      const created = { steps: 0, compacted: false, running: false }
      activity.set(sessionID, created)
      return created
    }

    yield* ctx.event
      .subscribe({ types: ["session.compaction.ended"] })
      .pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            track(String(event.data.sessionID)).compacted = true
          }),
        ),
        Effect.forkScoped,
      )

    yield* ctx.session.hook("experimental.step", (event) =>
      Effect.sync(() => {
        track(String(event.sessionID)).steps++
      }),
    )

    const auto = Effect.fn("HarnessPlugin.auto")(function* (sessionID: string) {
      const current = track(sessionID)
      const config = yield* settings
      if (current.running || !autoRefineDue({ ...current, settings: config })) return
      // Counters reset only after a completed review outcome: a parsed
      // rejection, or a successful apply. A failed review, propose or apply
      // leaves the interval intact so the next idle retries. Auto-apply is
      // local-only: global changes always go through manual approval.
      current.running = true
      yield* Effect.gen(function* () {
        const state = yield* harness.load(sessionID)
        const review = yield* ctx.session.generate({
          sessionID: Session.ID.make(sessionID),
          prompt: reviewPrompt(state),
        })
        const decision = parseReview(review.text)
        if (!decision) return
        if (!decision.shouldRefine) {
          current.steps = 0
          current.compacted = false
          return
        }
        const result = yield* propose(sessionID, "local", decision.instructions)
        if (!result) return
        const refinement = yield* harness.apply({ sessionID, ...result, trigger: "auto" })
        yield* stampRefined(sessionID, refinement)
        current.steps = 0
        current.compacted = false
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("auto-refine failed", { sessionID, cause })),
        Effect.ensuring(Effect.sync(() => (current.running = false))),
      )
    })

    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.forkIn(scope)(auto(String(event.sessionID))).pipe(Effect.asVoid),
    )

    yield* ctx.rpc
      .register(HarnessContract.Definition, {
        propose: (input, context) =>
          propose(input.sessionID, input.scope, input.instructions).pipe(
            Effect.mapError((error) =>
              context.error("harness.refine_failed", message(error), { message: message(error) }),
            ),
            Effect.flatMap((result) =>
              result
                ? Effect.succeed(result)
                : Effect.fail(
                    context.error(
                      "harness.refine_failed",
                      "The refine pass did not return a valid proposal. Try again or add instructions.",
                      { message: "The refine pass did not return a valid proposal. Try again or add instructions." },
                    ),
                  ),
            ),
          ),
        apply: (input, context) => {
          const problem = applyProposalError(input.proposal)
          if (problem) return Effect.fail(context.error("harness.invalid", problem, { message: problem }))
          return harness.apply(input).pipe(
            Effect.flatMap((refinement) => stampRefined(input.sessionID, refinement)),
            Effect.catchTag("Harness.ConflictError", (error) =>
              Effect.fail(context.error("harness.conflict", error.message, { message: error.message })),
            ),
            Effect.catchTag("Harness.InvalidEditError", (error) =>
              Effect.fail(context.error("harness.invalid", error.message, { message: error.message })),
            ),
          )
        },
        rollback: (input, context) =>
          harness.rollback(input).pipe(
            Effect.catchTag("Harness.ConflictError", (error) =>
              Effect.fail(context.error("harness.conflict", error.message, { message: error.message })),
            ),
            Effect.catchTag("Harness.RefinementNotFound", (error) =>
              Effect.fail(context.error("harness.not_found", error.message, { message: error.message })),
            ),
          ),
        history: (input) => harness.history(input.sessionID),
      })
      .pipe(Effect.orDie)
  }),
})
