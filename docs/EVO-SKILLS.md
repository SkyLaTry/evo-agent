# EVO skills

Skills are directories with a `SKILL.md` (frontmatter `name`, `description`,
optional metadata) plus any reference files. EVO loads them from:

- global: `~/.config/evo/skills/`
- project: `<project>/.opencode/skills/`

alongside the other configured skill roots (`.claude/skills`,
`.agents/skills`, URL sources and plugin-provided skills).

## Installing

```sh
evo skill list                 # global and project skills
evo skill add <source>         # directory, SKILL.md, or git URL
evo skill add <source> --project
evo skill add <source> --name my-skill
evo skill remove <name>        # --project for the project root
```

`add` copies a local directory (or the directory holding a `SKILL.md`) or does
a shallow `git clone` into the skills root, then verifies a `SKILL.md` exists.
Names are sanitized so a skill can never be written outside the root. `list`
prints name, scope and description; `remove` deletes the directory.

Agents can do the same themselves when their permissions allow it: they can
write `SKILL.md` files with the edit/write tools (this is what `/refine` uses),
or run `evo skill add` through the shell tool.

## Marketplace

`/marketplace` (alias `/market`) is the browse/install surface:

- **Search npm for plugins** queries the public npm search API and installs
  the selected package through `evo plugin add`.
- **Install a skill** takes a path, `SKILL.md` or git URL and runs
  `evo skill add`.

The same installers remain available from the shell. There is no hosted
EVO registry or curated catalog; npm is the plugin index and skills come
from paths or git URLs.

## Views

- `/skills` lists every loaded skill with its autodetected scope (global,
  project, other — derived from the skill's path) in wide terminals,
  attaches one to the prompt on enter, and removes one behind a confirmation
  (`ctrl+r`, runs `evo skill remove`).
- `/plugins` inventories TUI and server plugins with enable/disable, update
  checks and error details, and links to the marketplace via its
  **browse marketplace** action.
- Marketplace npm rows carry trust signals — version, weekly downloads
  (fetched bounded and degrading silently) and an official-scope badge —
  and installing a plugin first shows a confirmation with those signals,
  because npm packages run with the user's permissions.
