# NOTICE

EVO
Copyright (c) 2026 YODIA / SkyLaTry

Licensed under the Apache License, Version 2.0. See LICENSE.

## Upstream (MIT)

Fork of [OpenCode](https://github.com/sst/opencode)
(MIT — Copyright (c) 2025 opencode). Base commit:
`262817d73c305fab9efe601a580838b060ce6d5b`. MIT text:
`LICENSES-MIT-OpenCode.txt`. Upstream portions remain MIT; Yodia
packaging and Yodia-authored modifications are Apache-2.0.

EVO is not affiliated with the OpenCode project and is not an OpenCode
release. Upstream package scopes (`@opencode/*`) and integration IDs remain
as upstream.

## Product boundary

This tree is the **agent engine** (CLI `evo`) — Yodia's default agent —
not the Yodia desktop. The desktop is **AGPL-3.0-or-later** (separate repo).
See Yodia `docs/LICENSE-ARCHITECTURE.md`.

- Agent swarms and LAN/Tailscale mirroring are not part of this repository.
- The RLM design builds on OpenCode's Code Mode.