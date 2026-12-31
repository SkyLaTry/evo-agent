export * as Harness from "./harness.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"
import { optional } from "./schema.js"

export const Kind = Schema.Literals(["prompt", "memory", "skill", "subagent"])
export type Kind = Schema.Schema.Type<typeof Kind>

export const Scope = Schema.Literals(["local", "global"])
export type Scope = Schema.Schema.Type<typeof Scope>

export const Entry = Schema.Struct({
  id: optional(Schema.String),
  kind: optional(Kind),
  title: Schema.String,
  content: Schema.String,
  path: optional(Schema.String),
  reference: optional(Schema.Record(Schema.String, Schema.Unknown)),
  arguments: optional(Schema.Record(Schema.String, Schema.Unknown)),
  metadata: optional(Schema.Record(Schema.String, Schema.Unknown)),
  scope: optional(Scope),
  source: optional(Schema.String),
  created_at: optional(Schema.String),
  updated_at: optional(Schema.String),
  version: optional(Schema.Int),
}).annotate({ identifier: "Harness.Entry" })
export type Entry = Schema.Schema.Type<typeof Entry>

export const Edit = Schema.Struct({
  action: Schema.Literals(["create", "update", "delete"]),
  kind: Kind,
  id: optional(Schema.String),
  title: optional(Schema.String),
  content: optional(Schema.String),
  path: optional(Schema.String),
  reference: optional(Schema.Record(Schema.String, Schema.Unknown)),
  arguments: optional(Schema.Record(Schema.String, Schema.Unknown)),
  metadata: optional(Schema.Record(Schema.String, Schema.Unknown)),
  reason: optional(Schema.String),
}).annotate({ identifier: "Harness.Edit" })
export type Edit = Schema.Schema.Type<typeof Edit>

/** What the model returns; the caller supplies the scope. */
export const ProposalDraft = Schema.Struct({
  summary: Schema.String,
  rationale: Schema.String,
  expectedOutcome: Schema.String,
  edits: Schema.Array(Edit),
}).annotate({ identifier: "Harness.ProposalDraft" })
export type ProposalDraft = Schema.Schema.Type<typeof ProposalDraft>

export const Proposal = Schema.Struct({
  ...ProposalDraft.fields,
  scope: Scope,
}).annotate({ identifier: "Harness.Proposal" })
export type Proposal = Schema.Schema.Type<typeof Proposal>

export const AppliedEdit = Schema.Struct({
  action: Schema.Literals(["create", "update", "delete"]),
  kind: Kind,
  id: Schema.String,
  before: optional(Entry),
  after: optional(Entry),
  reason: optional(Schema.String),
}).annotate({ identifier: "Harness.AppliedEdit" })
export type AppliedEdit = Schema.Schema.Type<typeof AppliedEdit>

export const Refinement = Schema.Struct({
  id: Schema.String,
  scope: optional(Scope),
  trigger: Schema.String,
  summary: optional(Schema.String),
  rationale: optional(Schema.String),
  expectedOutcome: optional(Schema.String),
  created_at: Schema.String,
  rollbackOf: optional(Schema.String),
  edits: Schema.Array(AppliedEdit),
}).annotate({ identifier: "Harness.Refinement" })
export type Refinement = Schema.Schema.Type<typeof Refinement>

const Input = Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String }))
const Message = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))

/** The refine RPC: propose server-side, then apply or roll back the approved edits. */
export const Definition = Rpc.define({
  id: "evo.harness",
  methods: {
    propose: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          sessionID: Schema.String,
          scope: Scope,
          instructions: optional(Schema.String),
        }),
      ),
      output: Schema.toStandardSchemaV1(
        Schema.Struct({
          proposal: Proposal,
          baseline: Schema.String,
        }),
      ),
      errors: { "harness.refine_failed": Message },
    },
    apply: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          sessionID: Schema.String,
          proposal: Proposal,
          baseline: Schema.String,
        }),
      ),
      output: Schema.toStandardSchemaV1(Refinement),
      errors: { "harness.conflict": Message, "harness.invalid": Message },
    },
    rollback: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          sessionID: Schema.String,
          refinementID: Schema.String,
        }),
      ),
      output: Schema.toStandardSchemaV1(Refinement),
      errors: { "harness.conflict": Message, "harness.not_found": Message },
    },
    history: {
      input: Input,
      output: Schema.toStandardSchemaV1(Schema.Array(Refinement)),
    },
  },
  events: {},
})
