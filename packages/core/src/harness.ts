export * as Harness from "./harness.js"

import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { createHash, randomUUID } from "node:crypto"
import path from "node:path"
import { Instructions } from "./instructions/index.js"

import {
  AppliedEdit,
  Edit,
  Entry,
  Kind,
  Proposal,
  Refinement,
  Scope,
} from "@opencode/schema/harness"
export { AppliedEdit, Edit, Entry, Kind, Proposal, Refinement, Scope }
export const KINDS: readonly Kind[] = Kind.literals

const Entries = Schema.Struct({
  prompt: Schema.optional(Schema.Record(Schema.String, Entry)),
  memory: Schema.optional(Schema.Record(Schema.String, Entry)),
  skill: Schema.optional(Schema.Record(Schema.String, Entry)),
  subagent: Schema.optional(Schema.Record(Schema.String, Entry)),
})

export const State = Schema.Struct({
  schema: Schema.optional(Schema.Int),
  entries: Schema.optional(Entries),
  refinements: Schema.optional(Schema.Array(Refinement)),
})
export type State = Schema.Schema.Type<typeof State>

export type Document = {
  entries: Record<Kind, Record<string, Entry>>
  refinements: Refinement[]
}
export type Merged = Document

export class ConflictError extends Schema.TaggedError<ConflictError>()("Harness.ConflictError", {
  message: Schema.String,
}) {}

export class InvalidEditError extends Schema.TaggedError<InvalidEditError>()("Harness.InvalidEditError", {
  index: Schema.Int,
  reason: Schema.String,
}) {
  override get message() {
    return `Harness edit ${this.index + 1}: ${this.reason}`
  }
}

export class RefinementNotFoundError extends Schema.TaggedError<RefinementNotFoundError>()(
  "Harness.RefinementNotFound",
  { id: Schema.String },
) {
  override get message() {
    return `No harness refinement ${this.id}`
  }
}

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(State))
const empty = (): Document => ({
  entries: { prompt: {}, memory: {}, skill: {}, subagent: {} },
  refinements: [],
})

/** Reads one state document, degrading a missing or corrupt file to no entries. */
export function parse(text: string | undefined, scope: Scope): Document {
  if (!text) return empty()
  const state = Option.getOrUndefined(decode(text))
  if (!state) return empty()
  const merged = empty()
  for (const kind of KINDS) {
    const records = state.entries?.[kind] ?? {}
    for (const [id, entry] of Object.entries(records)) {
      // The file key is the entry's raw identity; a merge-time collision
      // renames the merged key (local:<id>) but never this field, so ids
      // shown to the proposal model always resolve against the scope file.
      merged.entries[kind][id] = { ...entry, kind, scope: entry.scope ?? scope, id: entry.id ?? id }
    }
  }
  merged.refinements = (state.refinements ?? []).map((item) => ({ ...item, scope: item.scope ?? scope }))
  return merged
}

/** Global entries first, then local ones; a local id that collides is prefixed so both stay addressable. */
export function merge(global: Document, local: Document | undefined): Merged {
  const merged = empty()
  for (const kind of KINDS) {
    Object.assign(merged.entries[kind], global.entries[kind])
    for (const [id, entry] of Object.entries(local?.entries[kind] ?? {})) {
      const key = merged.entries[kind][id] === undefined ? id : `local:${id}`
      merged.entries[kind][key] = { ...entry, kind, scope: "local" }
    }
  }
  const byID = new Map<string, Refinement>()
  for (const item of global.refinements) byID.set(item.id, item)
  for (const item of local?.refinements ?? []) byID.set(item.id, item)
  merged.refinements = [...byID.values()]
  return merged
}

/** A stable digest of one scope's entries, for optimistic conflict checks. */
export function digest(document: Pick<Document, "entries">) {
  const ordered = Object.fromEntries(
    KINDS.map((kind) => [
      kind,
      Object.fromEntries(Object.entries(document.entries[kind]).sort(([a], [b]) => a.localeCompare(b))),
    ]),
  )
  return createHash("sha256").update(JSON.stringify(ordered)).digest("hex")
}

const TITLES: Record<Kind, string> = {
  prompt: "Prompt notes",
  memory: "Memory",
  skill: "Skills",
  subagent: "Subagents",
}
const ENTRY_LIMIT = 2_000
const TOTAL_LIMIT = 16_000
/**
 * Refinement log cap per scope file. Every apply/rollback appends a full
 * before/after record, and the auto gate appends one per checkpoint — without
 * a cap the document grows without bound and every load() parses all of it.
 * The history keeps the most recent ones; rolling a refinement off the log
 * makes its id roll back as not-found (honest, visible).
 */
const MAX_REFINEMENTS = 100

const clip = (text: string, limit: number) => (text.length <= limit ? text : `${text.slice(0, limit - 1)}…`)

/** The system-prompt block. Returns "" for an empty harness. */
export function render(state: Pick<Merged, "entries">): string {
  const lines = [
    "<continual-harness>",
    "These persistent entries were written by the user or a refine pass. Follow them when relevant. Entries marked global apply everywhere; local ones belong to this session.",
  ]
  const groups = KINDS.flatMap((kind) => {
    const entries = Object.entries(state.entries[kind])
    if (entries.length === 0) return []
    return [
      ["", `## ${TITLES[kind]}`],
      ...entries.flatMap(([id, entry]) => {
        const details = [
          entry.path ? `path: ${entry.path}` : undefined,
          entry.reference ? `reference: ${JSON.stringify(entry.reference)}` : undefined,
          entry.arguments ? `arguments: ${JSON.stringify(entry.arguments)}` : undefined,
        ].filter((line): line is string => line !== undefined)
        const label = id.startsWith("local:") ? id : `${entry.scope}:${id}`
        return [["", `### ${entry.title} [${label}]`, ...details, clip(entry.content, ENTRY_LIMIT)]]
      }),
    ]
  })
  if (groups.length === 0) return ""
  let total = lines.join("\n").length
  for (const group of groups) {
    const text = group.join("\n")
    if (total + text.length > TOTAL_LIMIT) {
      lines.push("", "- more harness entries omitted")
      break
    }
    lines.push(...group)
    total += text.length
  }
  lines.push("</continual-harness>")
  return lines.join("\n")
}

const slug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)

/** Applies validated edits to one scope's entries. Throws InvalidEditError on the first bad edit. */
export function applyEdits(
  entries: Readonly<Record<Kind, Readonly<Record<string, Entry>>>>,
  edits: readonly Edit[],
  options: { scope: Scope; now: string },
) {
  const next: Document["entries"] = {
    prompt: { ...entries.prompt },
    memory: { ...entries.memory },
    skill: { ...entries.skill },
    subagent: { ...entries.subagent },
  }
  const applied: AppliedEdit[] = []
  edits.forEach((edit, index) => {
    const group = next[edit.kind]
    const id = edit.id ?? (edit.title ? slug(edit.title) : "")
    if (!id) throw new InvalidEditError({ index, reason: "create and update need an id or a title" })
    if (edit.action === "create") {
      if (group[id]) throw new InvalidEditError({ index, reason: `${edit.kind} "${id}" already exists` })
      if (!edit.title || !edit.content)
        throw new InvalidEditError({ index, reason: "create needs a title and content" })
      const entry: Entry = {
        id,
        kind: edit.kind,
        title: edit.title,
        content: edit.content,
        path: edit.path,
        reference: edit.reference,
        arguments: edit.arguments,
        metadata: edit.metadata,
        scope: options.scope,
        source: "refine",
        created_at: options.now,
        updated_at: options.now,
        version: 1,
      }
      group[id] = entry
      applied.push({ action: "create", kind: edit.kind, id, after: entry, reason: edit.reason })
      return
    }
    const before = group[id]
    if (!before) throw new InvalidEditError({ index, reason: `${edit.kind} "${id}" does not exist` })
    if (edit.action === "delete") {
      delete group[id]
      applied.push({ action: "delete", kind: edit.kind, id, before, reason: edit.reason })
      return
    }
    const after: Entry = {
      ...before,
      title: edit.title ?? before.title,
      content: edit.content ?? before.content,
      path: edit.path ?? before.path,
      reference: edit.reference ?? before.reference,
      arguments: edit.arguments ?? before.arguments,
      metadata: edit.metadata ?? before.metadata,
      updated_at: options.now,
      version: (before.version ?? 1) + 1,
    }
    group[id] = after
    applied.push({ action: "update", kind: edit.kind, id, before, after, reason: edit.reason })
  })
  return { entries: next, applied }
}

/** Reverts a refinement if nothing it wrote has changed since. */
export function rollbackEdits(
  entries: Readonly<Record<Kind, Readonly<Record<string, Entry>>>>,
  refinement: Refinement,
  options: { now: string },
) {
  const next: Document["entries"] = {
    prompt: { ...entries.prompt },
    memory: { ...entries.memory },
    skill: { ...entries.skill },
    subagent: { ...entries.subagent },
  }
  const applied: AppliedEdit[] = []
  for (const edit of refinement.edits.toReversed()) {
    const group = next[edit.kind]
    const current = group[edit.id]
    const same = (left: Entry | undefined, right: Entry | undefined) =>
      JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
    if (edit.after !== undefined) {
      if (!same(current, edit.after))
        throw new ConflictError({
          message: `${edit.kind} "${edit.id}" changed after refinement ${refinement.id}`,
        })
      if (edit.action === "create") {
        delete group[edit.id]
        applied.push({ action: "delete", kind: edit.kind, id: edit.id, before: current })
        continue
      }
      group[edit.id] = { ...edit.before!, updated_at: options.now, version: (current?.version ?? 1) + 1 }
      applied.push({ action: "update", kind: edit.kind, id: edit.id, before: current, after: group[edit.id] })
      continue
    }
    if (current !== undefined)
      throw new ConflictError({
        message: `${edit.kind} "${edit.id}" was recreated after refinement ${refinement.id}`,
      })
    group[edit.id] = edit.before!
    applied.push({ action: "create", kind: edit.kind, id: edit.id, after: edit.before })
  }
  return { entries: next, applied }
}

export interface Interface {
  readonly load: (sessionID: string) => Effect.Effect<Merged>
  readonly text: (sessionID: string) => Effect.Effect<string>
  readonly instructions: (sessionID: string) => Instructions.List
  readonly history: (sessionID: string) => Effect.Effect<Refinement[]>
  readonly digest: (scope: Scope, sessionID: string) => Effect.Effect<string>
  readonly apply: (input: {
    sessionID: string
    proposal: Proposal
    baseline: string
    trigger?: string
  }) => Effect.Effect<Refinement, ConflictError | InvalidEditError>
  readonly rollback: (input: {
    sessionID: string
    refinementID: string
  }) => Effect.Effect<Refinement, ConflictError | RefinementNotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Harness") {}

/**
 * The only session IDs allowed to name a local harness file. Raw RPC strings
 * such as `ses_../../x` must not traverse out of the harness directory, and
 * `Session.ID`'s loose startsWith("ses") check does not rule them out.
 */
const SESSION_ID_PATTERN = /^ses_[A-Za-z0-9_-]+$/
function requireSessionID(sessionID: string) {
  if (!SESSION_ID_PATTERN.test(sessionID)) throw new Error(`invalid sessionID: ${sessionID}`)
  return sessionID
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const globalFile = path.join(global.config, "harness", "harness_state.json")
    const localFile = (sessionID: string) => path.join(global.state, "harness", `${requireSessionID(sessionID)}.json`)
    const file = (scope: Scope, sessionID: string) => (scope === "global" ? globalFile : localFile(sessionID))
    const read = (scope: Scope, sessionID: string) =>
      fs
        .readFileStringSafe(file(scope, sessionID))
        .pipe(Effect.orElseSucceed(() => undefined))
        .pipe(Effect.map((text) => parse(text, scope)))
    const write = (scope: Scope, sessionID: string, document: Document) =>
      Effect.gen(function* () {
        const target = file(scope, sessionID)
        yield* fs.ensureDir(path.dirname(target))
        const temp = `${target}.${process.pid}.${randomUUID()}.tmp`
        yield* fs.writeFileString(
          temp,
          JSON.stringify({ schema: 1, entries: document.entries, refinements: document.refinements }, null, 2) + "\n",
        )
        yield* fs.chmod(temp, 0o600).pipe(Effect.orElseSucceed(() => undefined))
        yield* fs.rename(temp, target)
      }).pipe(Effect.orDie)
    const load = Effect.fn("Harness.load")(function* (sessionID: string) {
      requireSessionID(sessionID)
      const [globalState, localState] = yield* Effect.all([read("global", sessionID), read("local", sessionID)])
      return merge(globalState, localState)
    })
    const readDigest = Effect.fn("Harness.digest")(function* (scope: Scope, sessionID: string) {
      requireSessionID(sessionID)
      return digest(yield* read(scope, sessionID))
    })
    const apply = Effect.fn("Harness.apply")(function* (input: {
      sessionID: string
      proposal: Proposal
      baseline: string
      trigger?: string
    }) {
      requireSessionID(input.sessionID)
      const current = yield* read(input.proposal.scope, input.sessionID)
      if (digest(current) !== input.baseline)
        return yield* new ConflictError({ message: "The harness changed since this proposal was made. Run /refine again." })
      const now = new Date().toISOString()
      const { entries, applied } = applyEdits(current.entries, input.proposal.edits, {
        scope: input.proposal.scope,
        now,
      })
      const refinement: Refinement = {
        id: `refine_${randomUUID()}`,
        scope: input.proposal.scope,
        trigger: input.trigger ?? "manual",
        summary: input.proposal.summary,
        rationale: input.proposal.rationale,
        expectedOutcome: input.proposal.expectedOutcome,
        created_at: now,
        edits: applied,
      }
      yield* write(input.proposal.scope, input.sessionID, {
        entries,
        refinements: [...current.refinements, refinement].slice(-MAX_REFINEMENTS),
      })
      return refinement
    })
    const rollback = Effect.fn("Harness.rollback")(function* (input: { sessionID: string; refinementID: string }) {
      requireSessionID(input.sessionID)
      const merged = yield* load(input.sessionID)
      const target = merged.refinements.find((item) => item.id === input.refinementID)
      if (!target) return yield* new RefinementNotFoundError({ id: input.refinementID })
      const scope = target.scope ?? "local"
      const current = yield* read(scope, input.sessionID)
      const now = new Date().toISOString()
      const { entries, applied } = rollbackEdits(current.entries, target, { now })
      const refinement: Refinement = {
        id: `refine_${randomUUID()}`,
        scope,
        trigger: "rollback",
        rollbackOf: target.id,
        summary: `Rollback ${target.id}`,
        created_at: now,
        edits: applied,
      }
      yield* write(scope, input.sessionID, {
        entries,
        refinements: [...current.refinements, refinement].slice(-MAX_REFINEMENTS),
      })
      return refinement
    })
    const emptyState = (state: Merged) => KINDS.every((kind) => Object.keys(state.entries[kind]).length === 0)
    const Value = Schema.Struct({ entries: Schema.Record(Kind, Schema.Record(Schema.String, Entry)) })
    type HarnessView = Schema.Schema.Type<typeof Value>
    return Service.of({
      load,
      text: (sessionID) => Effect.map(load(sessionID), render),
      history: (sessionID) => Effect.map(load(sessionID), (state) => state.refinements),
      digest: readDigest,
      apply,
      rollback,
      instructions: (sessionID) =>
        Instructions.make<HarnessView>({
          key: Instructions.Key.make("evo/harness"),
          codec: Schema.toCodecJson(Value),
          read: load(sessionID).pipe(Effect.map((state) => (emptyState(state) ? Instructions.removed : state))),
          render: {
            initial: (state) => render(state),
            changed: (_previous, state) =>
              `The continual harness changed. Here is the complete current state:\n\n${render(state)}`,
            removed: () => "The continual harness entries no longer apply. Disregard them.",
          },
        }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [FSUtil.node, Global.node] })
