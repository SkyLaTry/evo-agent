# EVO subagent models

## Subagent model resolution

When EVO starts a subagent, the model is chosen in this order (first match
wins):

1. An explicit `model` on the call (`subagent` tool, `agent()` / `agent.start()`).
2. The session's `evo.subagent` metadata.
3. The global `subagent.model` in `~/.config/evo/cli.json`.
4. The subagent agent's configured model.
5. The parent session's model (a persistent-reasoning variant is dropped).

`llm()` is a stateless single call and keeps its own model option/behaviour.
Unknown or unavailable ids in 2 or 3 are ignored, so an unset or stale
preference falls back to the default behaviour. Step 4 is likewise checked
at spawn time: a configured model (or pinned variant) that no longer
resolves drops to the inherited parent model instead of failing the
subagent — an explicit model in step 1 stays a hard error, and a provider
that fails mid-run surfaces its error rather than silently retrying on
another model.

## Setting it

In `/models`, select a model and press `ctrl+s` (the **use for subagents**
action, available from both the free-model and connected-model lists), then
choose a scope:

- **This session** writes `evo.subagent` into the session metadata.
- **All sessions** writes `subagent.model` into the TUI config.
- Clear actions remove either one.

This lets a user run a local primary model while subagents use another
provider, or the reverse, without changing the default when unset.

## Mid-run model switching

A model change during an active run reaches the session from its **next step**,
never interrupting the step already streaming: the runner resolves the
session's model per step (`SessionRunnerModel.select` reads the session row
the `ModelSelected` projection just wrote), so the in-flight `llm.stream`
finishes on the old model and the next one uses the new.

- **Primary agent:** while the session runs, the composer's selection commits
  immediately (model dialog, Shift+Tab cycling) instead of waiting for the
  next submit. Idle sessions keep the draft-until-submit behaviour.
- **Subagents:** open the member's session and change its model there; the
  change reaches the member from its next step like any session's.

## Coordinators and agent creation

A coordinator is an ordinary agent with the `subagent` tool: the tool's
context hook lists every non-primary agent (mode `all` or `subagent`) with its
description, so custom and activated harness agents — a health specialist, a
security reviewer, Agent Zero — are discoverable and spawnable by name from
any session. Harness agents run one invocation at a time; a
second concurrent spawn of the same harness is refused by the bridge, so a
coordinator should not fan one harness out in parallel.

Agents can also be created on demand: `/agents` (F5) writes a custom agent
into the central config `agents` record, which the server reloads live. A
coordinator that needs a new role can do the same by editing `opencode.json`
with its edit tools — the new agent then appears in the subagent list for
subsequent spawns. Built-in `build` and `plan` cannot be deleted, deactivated,
or edited from `/agents`; user-created agents can, and deactivation moves
them to the Disabled section of `/agents`.

