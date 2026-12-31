# EVO message queuing and steering

Review date 2026-12-23. The inbox core is upstream OpenCode code; EVO did
not change its delivery or planning logic. This records the contract and what
was verified.

## Semantics

`@opencode/schema/session-inbox` defines two delivery modes:

- **steer** (default): delivered before the agent's next model call, even
  mid-work. Several steers are promoted together at a step boundary, so a
  batch resets the selected agent's step allowance once.
- **queue**: waits until the agent finishes its current work, then delivers
  one queued item at a time at idle boundaries.

`SessionInbox.plan` (in `packages/core/src/session/inbox.ts`) plans each
boundary over pending items in admission order:

1. Steers go first. A steered compaction ahead of every steered prompt is
   handled before those prompts; otherwise the steered prompts up to the first
   steered control are promoted together.
2. A steered move is never crossed by a compaction, because a move changes the
   context location.
3. With no steers, the queue head is considered: a queued control is handled
   when the boundary allows control work, a queued prompt only at an idle
   (`input`) boundary, and otherwise the boundary is parked.
4. Reach is derived from runner position: fresh/between turns allow `input`;
   mid-step boundaries allow steers and control only.

Inbox items can be cancelled, have their delivery changed, or be reordered
between admission and delivery; `session.inbox.enqueued` /
`inbox.delivery.changed` / `inbox.reordered` events keep clients in sync.
Reordering (`session.inbox.reorder` — experimental endpoint; core
`SessionInbox.reorder` → the `projectReordered` projection swaps
`enqueued_seq` between adjacent queued items) changes the delivery order at
once; queued user prompts and queued goal notices participate, and a move
past an end of the order is a conflict.

Queued goals ride the same inbox: a `/goal` set with queue delivery (or the
goal dialog's queue action) parks the kickoff — synthetic notice metadata
`{source: "goal", queuedGoal: true}` — behind earlier queued work with the
goal dormant (judge and reminder hooks skip while it is pending). Delivery
clears the queued flag and activates the goal in the same execution;
continuations then steer (composer-queued) or keep queueing (dialog-queued)
until resume, pause, or clear. Pausing clears the queued flag so a parked
kickoff can never reactivate a paused goal; resume cancels parked goal
items and steers. Goal notices participate in reorder and show a gold
`[GOAL]` badge in the queued list while pending.

## TUI affordances

- `Enter` sends with **steer**; `leader+Enter` (`prompt.queue`) sends with
  **queue**.
- Queued prompts show in a `N queued · <next>` dock above the composer.
- Pending user messages render in the transcript. A pending **steer** row opens
  a menu to move it to the queue or delete it; a queued row opens its message
  dialog. `/undo` also undoes a pending prompt.
- The queued-prompts dialog can promote a queued prompt to steer, delete it, or
  undo it back into the composer. Each row carries yellow `[▲]`/`[▼]` chevron
  buttons (bold on hover) that reorder the queue — queued-prompt moves change
  the server delivery order at once, and the still-open dialog refreshes in
  place when the reorder broadcast lands; improve entries (below) reorder among
  themselves.
- Right-click **Improve** while the session runs queues the refinement instead
  of competing with the run: entries live in a TUI-local registry
  (`packages/tui/src/component/prompt/improve-queue.ts`), run at the next
  queued-delivery boundary or when the session goes idle, in list order, and
  show in the queued-prompts dialog (`improve · pending/done`). Undoing a done
  improve entry restores the pre-improve composer text the same way undoing a
  queued message does.
- Running **timers** (`/timer`) also list in the queued-prompts dialog with a
  live countdown and stop via the same delete/undo keys; the sidebar timer
  section adds clickable `[edit]`/`[stop]` buttons per row.

## Compaction: what `/compact` reuses

`/compact` always compacts: it admits a compaction control row (coalescing with
a pending one — never duplicating it), wakes the session, and the runner handles
it at the next boundary. Manual compaction never skips. The one reuse path is the
**held background summary**: when context nears the ceiling (within
`PRECOMPUTE_LEAD`), background precompute writes a summary of everything before
the latest measured response and holds it (one per session). A `/compact` swaps
that held summary in — no new AI call — only when it still passes every check:

- history unchanged since the summary's anchor (first message still present,
  anchor findable),
- the verbatim tail (anchor onward) fits 40% of the current budget,
- the background generation succeeded (two failures retire it),
- the session is not in native compaction mode.

Otherwise the held summary is discarded and a fresh AI summary is written. So a
fresh summary happens whenever the session sits far from the ceiling (precompute
never ran), `compaction.background`/`compaction.auto` is off, the history moved
on past the anchor, the tail outgrew its share, or generation failed. Settings:
`compaction.auto`, `compaction.background` (default on), `compaction.keep`,
`compaction.buffer` in the central config.

## Review result

No defect was found in the steer/queue planning or delivery logic. One
adjacent issue surfaced while adding `/refine`: a slash command that submits a
new prompt from inside the submission that dispatched it was silently dropped
by the re-entrancy guard. The prompt now serializes that case with
`submitAfterCurrent(delivery)`, so the prepared prompt is admitted after the
dispatching submission settles.

## Verification

- `packages/core/test/session-inbox-plan.test.ts`: 10 tests covering steer
  priority, compaction ordering, move boundaries, queue parking and reach.
- `packages/tui/test/mini/runtime.queue.test.ts`,
  `test/command-selection.test.tsx`, `test/compact-admission.test.tsx`,
  `test/cli/tui/refine.test.tsx`, startup-prompt tests and the prompt suites:
  185 TUI tests pass in the queue/prompt batch.
- EVO added the queued-prompt cap (`MAX_QUEUED_PER_SESSION`, 25, owned by
`packages/schema/src/session-inbox.ts`); the upstream delivery/planning
logic is unchanged.
