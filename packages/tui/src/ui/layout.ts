export const SESSION_SIDEBAR_WIDTH = 42
export const SESSION_SIDEBAR_MIN_WIDTH = 32
export const SESSION_TABS_COMPACT_WIDTH = 5
export const SESSION_TABS_COMPACT_BREAKPOINT = 12
export const SESSION_SIDEBAR_MAX_WIDTH = 72
export const SESSION_CONTENT_MIN_WIDTH = 44
const SESSION_CONTENT_PREFERRED_WIDTH = 64
// Like vertical tabs, a docked panel fits when the session keeps its preferred width beside a minimum-width pane.
// Narrower, panels take over the screen.
export const SESSION_PANEL_SPLIT_MIN_WIDTH = SESSION_CONTENT_PREFERRED_WIDTH + SESSION_CONTENT_MIN_WIDTH

/**
 * The rail's width for the space available. A rail holding lists (agents,
 * MCP, todos) keeps its full width; a compact one (context, RLM) needs less.
 * It never squeezes the session below its minimum.
 */
export function sessionSidebarWidth(available: number, density: "compact" | "full" = "full") {
  const preferred = density === "full" ? SESSION_SIDEBAR_WIDTH : 34
  const room = Math.max(SESSION_SIDEBAR_MIN_WIDTH, available - SESSION_CONTENT_MIN_WIDTH)
  return Math.max(SESSION_SIDEBAR_MIN_WIDTH, Math.min(preferred, SESSION_SIDEBAR_MAX_WIDTH, room))
}

export function sessionTabsFitVertically(total: number, width = SESSION_SIDEBAR_WIDTH) {
  return total >= width + SESSION_CONTENT_PREFERRED_WIDTH
}

export function clampSessionTabsWidth(width: number, total: number) {
  return Math.max(
    SESSION_TABS_COMPACT_WIDTH,
    Math.min(width, SESSION_SIDEBAR_MAX_WIDTH, total - SESSION_CONTENT_MIN_WIDTH),
  )
}

export function clampSessionPaneWidth(width: number, total: number) {
  const half = Math.max(1, Math.floor(total / 2))
  // Preserve the equal split when there is not enough room for both pane minima.
  return Math.max(Math.min(24, half), Math.min(width, Math.max(half, total - SESSION_CONTENT_MIN_WIDTH)))
}
