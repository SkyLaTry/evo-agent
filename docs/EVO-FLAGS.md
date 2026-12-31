# EVO flags, experiments and debug settings

EVO has three separate layers. They do not share a store.

## 1. Server feature flags

Source: `packages/schema/src/config/flag.ts`, read with
`Flag.enabled("<key>")` from `@opencode/core/flag`.

- Registry keys include `full_codemode`, `codemode_repl`, `codemode_agents`,
  `rich_media`, `home_memory`, `todo`, `model_speeds`, `sqlite_fts` and others.
- Defaults: **on in local and dev builds, off otherwise**. `todo` and
  `model_speeds` are opt-in-only (always need an explicit setting);
  `opencode_api` is local-only (never on outside local/dev).
- Set in the server config (`~/.config/evo/opencode.json`):
  `"experimental": { "<key>": true }`, or in the environment:
  `OPENCODE_FLAGS=key1,key2`, `all`, or `all,-key`.
- A subset is reported to clients at `GET /api/experimental/flag`
  (`ui` list in the registry) so the UI can adapt.

The installed `evo` binary reports channel `evo`, which is release-like, so
flags are off unless set. Running from the checkout (`bun run dev`) uses the
`local` channel, where they default on. RLM does not depend on the global
Code Mode flags: `evo.rlm` forces its modes per session.

## 2. TUI experiments

Source: `packages/tui/src/component/dialog-experiments.tsx`, stored under
`experimental` in `~/.config/evo/cli.json`.

Open with `/experiments`, the command palette, or the DevTools bar's
Experiments button. Entries show an on/off footer and toggle with Enter:

- `new-designs` (default on)
- `client-mcp` (TUI tools)
- `session-find`
- `compaction_fold`
- `terminal-results` (OSC 7501 unread/error badges)
- `rich_media` (delegates to the `rich_media` server flag's client-side value)

## 3. Debug settings

Stored under `debug` in `~/.config/evo/cli.json`, now also editable in
`/settings` → Debug:

- `debug.devtools`: show the DevTools bar. Default `false`, except local
  builds where the channel is `local`.
- `debug.turn_tokens`: `false` (default), `true`, or `"verbose"`; shows
  per-turn token diagnostics under responses.
- `debug.timing`: `false` (default); time-to-first-draw diagnostics.

The DevTools bar can toggle these live as well.

## Was turn-token display duplicated?

No. `debug.turn_tokens` is upstream OpenCode TUI behavior
(`packages/tui/src/component/devtools-bar.tsx` and the TUI config schema). The
EVO fork did not add or change it: `git diff 262817d7...HEAD` shows no
turn-token changes, and its default is `false`. It is not enabled in
`~/.config/evo/cli.json`. The EVO context gauge in the sidebar/footer is a
different feature: it shows context-window usage, not per-turn token
diagnostics.
