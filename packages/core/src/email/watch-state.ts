export * as EmailWatchState from "./watch-state.js"

/**
 * Per-folder watcher bookkeeping. IMAP UIDs belong to one mailbox: every watched folder tracks
 * its own watermark and UIDVALIDITY, so a busy INBOX can never mask new mail in another folder.
 * A type alias (not an interface) so it satisfies Schema.Json's index signature for KV storage.
 */
export type FolderState = {
  /** The mailbox's UIDVALIDITY at the last poll; a change means the mailbox was rebuilt and UIDs restarted. */
  uidValidity: number | null
  /** Highest UID delivered so far; only UIDs above it are fresh. */
  lastUid: number
  /** Messages delivered from this folder since the counter started. */
  delivered: number
}

export type FolderStates = Record<string, FolderState>

/**
 * The KV value of one account across shapes: the pre-per-folder flat `{ lastUid, delivered }`
 * migrates to an INBOX entry; the current shape is `{ folders: { … } }`. Anything else seeds
 * empty — the first poll treats the window as fresh, which is the safe direction.
 */
export const migrateStored = (stored: unknown): FolderStates => {
  if (stored && typeof stored === "object" && "folders" in stored) {
    const folders = (stored as { folders: unknown }).folders
    if (!folders || typeof folders !== "object") return {}
    const out: FolderStates = {}
    for (const [name, value] of Object.entries(folders as Record<string, unknown>)) {
      const record = (value ?? {}) as { uidValidity?: unknown; lastUid?: unknown; delivered?: unknown }
      out[name] = {
        uidValidity: typeof record.uidValidity === "number" ? record.uidValidity : null,
        lastUid: typeof record.lastUid === "number" ? record.lastUid : 0,
        delivered: typeof record.delivered === "number" ? record.delivered : 0,
      }
    }
    return out
  }
  const legacy = stored as { lastUid?: unknown; delivered?: unknown } | null
  if (legacy && typeof legacy === "object" && typeof legacy.lastUid === "number")
    return {
      INBOX: { uidValidity: null, lastUid: legacy.lastUid, delivered: typeof legacy.delivered === "number" ? legacy.delivered : 0 },
    }
  return {}
}

/**
 * One folder's transition. A UIDVALIDITY change means the mailbox was rebuilt (UIDs restarted from
 * small numbers), so the watermark resets and the search window's mail delivers again — once.
 * Otherwise only UIDs above the watermark are fresh; the watermark advances to the newest fresh UID.
 */
export const advance = (
  state: FolderState,
  uidValidity: number | null,
  uids: readonly number[],
): { state: FolderState; fresh: number[] } => {
  const rebuilt = uidValidity !== null && state.uidValidity !== null && uidValidity !== state.uidValidity
  const watermark = rebuilt ? 0 : state.lastUid
  const fresh = uids.filter((uid) => uid > watermark)
  const newest = fresh.reduce((max, uid) => (uid > max ? uid : max), watermark)
  return {
    state: {
      uidValidity: uidValidity ?? state.uidValidity,
      lastUid: newest,
      delivered: state.delivered + fresh.length,
    },
    fresh,
  }
}