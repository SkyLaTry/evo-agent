# EVO refine

EVO's `/refine` is its continual-harness pass. EVO re-implements it on a
dedicated `evo.harness` store with a propose → approval → apply/rollback
RPC, deliberately parallel to EVO's design but on EVO's own files.

## How EVO refine works

Source: `vendor/evo/packages/coding-agent/src/core/refinement/refinement.ts`
and the refine wiring in `core/agent-session.ts`.

- **When it runs:** explicitly via `/refine [instructions] [--global]
  [--rollback <id>]`, from the `refine.run()` RLM tool, or automatically at a
  turn interval / after compaction. Automatic runs first ask a review model
  whether the checkpoint deserves refinement and for optional instructions.
- **What it edits:** a `harness_state.json` with four entry kinds - `prompt`
  (supplemental notes), `memory` (facts, preferences, decisions), `skill`
  (Python REPL skills with a call contract) and `subagent` (delegation specs).
  Each entry has an id, title, content, path, reference/arguments/metadata,
  scope, source and version.
- **How:** a separate model call receives the harness overview, prior
  refinement history and the recent conversation. It returns a JSON proposal
  (`summary`, `rationale`, `expectedOutcome`, `edits[]`). Edits are validated
  and applied to the target scope's state, and the result is appended to the
  session history (and to `refinements.jsonl` for global edits).
- **Scope:** local edits live in the session artifact directory; global edits
  live in the agent home. A local refine may read global entries but not
  update or delete them.
- **Rollback:** a later `/refine --rollback <id>` restores the snapshots
  recorded in the refinement result.
- **Surfaces:** harness entries are injected into the system prompt;
  extensions receive `session_before_refine` / `refine_complete`; the TUI shows
  a refinement outcome message.

## How EVO refine works

`/refine [--global] [instructions]` calls the server-side harness RPC
(`evo.harness.propose`). The server:

1. reads the merged harness and the target scope's digest as a baseline,
2. asks the session's model for a JSON proposal (summary, rationale, expected
   outcome, edits) with the harness overview, scope policy and your
   instructions in the prompt,
3. validates the JSON against the proposal schema (at most 12 edits) and
   forces the requested scope.

The TUI then shows a **Refine proposal** dialog with the rationale, expected
outcome and every edit (action, kind, title, reason, content preview):

- `a` / **apply** re-checks the baseline digest and writes the edits, recording
  a refinement with before/after entries.
- `h` / **history** lists past refinements; picking one asks before rolling it
  back. `/harness` (alias `/refinements`) opens that history directly.
- `esc` cancels.

Writes are atomic (`tmp` + rename, mode 600). A stale baseline is rejected
with a conflict error instead of overwriting another refine, and a rollback is
rejected if any entry it wrote has changed since. Each scope file keeps the
**most recent 100 refinements**; rolling one off the log makes its id roll
back as not-found. The proposal overview names entries by their raw id (the
`(scope)` marker carries the global/local distinction), so every id the model
is shown resolves against the scope file it edits.

## Automatic review gate

Off by default. Three settings under Session:

- **Auto-refine harness** (`harness.auto`)
- **Review interval** (`harness.interval`, default 10 model steps)
- **Auto-refine scope** (`harness.scope`, default `local`)

At session idle, EVO checks a per-session step counter and a compaction flag
(set by `session.compaction.ended`). When the interval is reached or a
compaction happened, a review model call decides whether the checkpoint is
worth refining and may pass instructions. If it approves, the same proposal
pass runs in the configured scope, requires a reason for every edit, applies
it, and records the refinement with trigger `auto`. The switches are read from
`cli.json`; no model call happens while the gate is off.

## Differences from EVO

- EVO does keep a harness store: global `harness/harness_state.json` under
  the config dir and session-local `harness/<sessionID>.json` under the state
  dir, merged local-over-global (`local:<id>` on collision). Entry kinds,
  ids and scopes mirror EVO's model; the store is EVO-owned and written
  only through the `evo.harness` RPC.
- EVO does use a separate proposal model call returning JSON, validated
  against a schema (at most 12 edits, reason per edit) and applied only
  after TUI approval with a baseline-digest conflict check. Rollback uses
  the recorded before/after entries, not session revert.
- The automatic gate reviews at idle after N steps or a compaction, rather
  than EVO's separate review cadence; auto-apply is local-scope only —
  global automatic changes always need manual approval. OpenCode's daily
  `home_memory` maintenance session is separate and flag-gated.
- Manual proposals require a reason for every edit, same as auto-refine.

## Verification

- `packages/core/test/harness.test.ts`: store parse/merge, apply/rollback
  with digest checks, proposal and review parsing, `autoRefineDue`.
- `packages/tui/test/prompt/refine.test.ts`: scope parsing and user
  instructions.
- `packages/tui/test/cli/tui/refine.test.tsx` and
  `refine-proposal.test.tsx`: `/refine` queues with the right scope and the
  proposal dialog applies/cancels.
- `bun typecheck` in `packages/core` and `packages/tui` (Bun 1.4.4).
