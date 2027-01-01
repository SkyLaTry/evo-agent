// Unique ports for the service tests. The old `availablePort` pattern (bind :0,
// read the port, stop, return it) raced: a just-released ephemeral port can be
// re-handed to another concurrent probe, so two service children then fight
// over one port and the loser never registers (test timeout). Tests here draw
// from a file-wide unique counter instead — the 41xxx range is clear of known
// services (evo/evox use 49374/49375, opencode 4096).
let drawn = 0

export function nextTestPort() {
  return 41_000 + (drawn++ % 900)
}