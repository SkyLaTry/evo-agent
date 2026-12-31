import {
  CliRenderEvents,
  RGBA,
  MouseEvent,
  type BoxRenderable,
  type Renderable,
  type ScrollBoxRenderable,
} from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { batch, createEffect, createMemo, createResource, createSignal, on, onCleanup, Show } from "solid-js"
import { useConfig } from "../config"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { InteractivityProvider } from "../context/interactivity"
import { HarnessRefineNotifier } from "./harness-refine-notifier"
import { useSessionTerminals } from "../context/session-terminals"
import { usePromptRef } from "../context/prompt"
import { usePanel } from "../context/panel"
import { useStorage } from "../context/storage"
import { Jepa } from "@opencode/schema/jepa"
import { useDialog } from "../ui/dialog"
import { Session } from "../routes/session"
import { Sidebar } from "../routes/session/sidebar"
import { clampSessionPaneWidth, SESSION_CONTENT_MIN_WIDTH, sessionSidebarWidth } from "../ui/layout"
import { createPaneResize } from "../ui/pane-resize"
import { PaneResizeHandle } from "../ui/pane-resize-handle"
import { useToast } from "../ui/toast"
import { TerminalPane } from "./terminal-pane"
import { PanelHost } from "./panel-host"
import { useMedia } from "../context/media"
import { sessionTodos } from "../util/todo"
import { t } from "../i18n"

export function SessionFrame(props: { sessionID: string; verticalTabsWidth: number }) {
  const sessions = useSessionTerminals()
  const prompt = usePromptRef()
  const config = useConfig()
  const lang = () => config.data.language
  const data = useData()
  const toast = useToast()
  const terminalError = () => toast.show({ variant: "error", message: t(lang(), "terminals.loadFailed") })
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const panels = usePanel()
  const dialog = useDialog()
  const media = useMedia()
  const availableWidth = () => Math.max(0, dimensions().width - props.verticalTabsWidth)
  const defaultPaneWidth = () => Math.max(1, Math.floor(panels.width() / 2))
  const [layout, updateLayout] = useStorage().store<{ paneWidth?: number; terminalWidth?: number }>("layout", {
    initial: {},
  })
  const paneResize = createPaneResize({
    value: () => layout.paneWidth ?? layout.terminalWidth ?? defaultPaneWidth(),
    defaultValue: defaultPaneWidth,
    clamp: (width) => clampSessionPaneWidth(width, panels.width()),
    fromMouse: (event) => dimensions().width - event.x - 1,
    contains: (event, width) => event.x >= dimensions().width - width - 1 && event.x <= dimensions().width - width,
    onCommit: (width) => {
      void updateLayout((draft) => {
        draft.paneWidth = width
      }).catch((error) => console.error("Failed to persist TUI layout", error))
    },
  })
  let resizeRelease = false
  const finishPaneResize = (event: MouseEvent) => {
    if (paneResize.resizing()) {
      // A captured drag-end can be followed by mouse-up on the focus overlay.
      resizeRelease = true
      queueMicrotask(() => {
        resizeRelease = false
      })
    }
    paneResize.onMouseUp(event)
  }
  const [sidebarOpen, setSidebarOpen] = createSignal(false)
  let sidebarScroll: ScrollBoxRenderable | undefined
  const [sessionWidth, setSessionWidth] = createSignal<number>()
  const [activePane, setActivePane] = createSignal<"session" | "right">("session")
  const [restoreTerminalFocus, setRestoreTerminalFocus] = createSignal(false)
  let focusTerminal: (() => void) | undefined
  let showTerminals: (() => void) | undefined
  let sessionScroll: ScrollBoxRenderable | undefined
  let sessionNode: BoxRenderable | undefined
  let rightNode: BoxRenderable | undefined
  let panelNode: BoxRenderable | undefined
  createResource(
    () => (sessions.available() ? props.sessionID : undefined),
    (sessionID) => sessions.refresh(sessionID).catch(() => undefined),
  )
  const session = () => sessions.get(props.sessionID)
  const selectedTerminal = () => {
    if (!sessions.available()) return
    const value = session()
    return value.terminals.find((terminal) => terminal.id === value.selectedTerminalID)
  }
  const activePanel = createMemo(() => {
    const current = panels.current()
    if (current?.sessionID === props.sessionID) return current
  })
  const fullscreen = () => activePanel() !== undefined && panels.presentation() === "fullscreen"
  createEffect(
    on([activePanel, () => selectedTerminal()?.id], ([panel, terminal], previous) => {
      if (panel && panel !== previous?.[0]) {
        setSidebarOpen(false)
        if (terminal) void sessions.selectTerminal(props.sessionID, null).catch(toast.error)
        return
      }
      if (terminal && terminal !== previous?.[1]) {
        setSidebarOpen(false)
        if (panel) panels.close()
      }
    }),
  )
  // What the rail would actually show. The title alone does not count, so an
  // idle, empty session lets the transcript take the column.
  const sidebarContent = createMemo(() => {
    const info = data.session.get(props.sessionID)
    if (!info) return { present: false, lists: false }
    const messages = data.session.message.list(props.sessionID)
    const context = messages.length > 0 || data.session.cost(props.sessionID) > 0
    const agents = data.session.family(props.sessionID).some((id) => id !== props.sessionID)
    const mcp = (data.location.mcp.server.list(info.location) ?? []).length > 0
    const todos = sessionTodos(messages, info.revert?.messageID).length > 0
    const rlm = info.metadata?.["evo.rlm"] === true
    const jepa = (Jepa.stateOf(info.metadata?.[Jepa.KEY])?.mode ?? "off") !== "off"
    return {
      present: context || agents || mcp || todos || rlm || jepa,
      lists: agents || mcp || todos,
    }
  })
  const sidebarWidth = createMemo(() =>
    sessionSidebarWidth(availableWidth(), sidebarContent().lists ? "full" : "compact"),
  )
  // EVO: dock the sidebar whenever the session pane keeps its minimum width
  // beside it (instead of the upstream fixed 120-col threshold, which left
  // 100-col terminals with an overlay sidebar despite 58 cols of room).
  const sidebarDockable = createMemo(
    () => availableWidth() - sidebarWidth() >= SESSION_CONTENT_MIN_WIDTH,
  )
  const sidebarVisible = createMemo(() => {
    if (data.session.get(props.sessionID)?.parentID) return false
    if (sidebarOpen()) return true
    if ((config.data.session?.sidebar ?? "auto") !== "auto") return false
    if (!sidebarContent().present) return false
    return sidebarDockable()
  })
  const rightPane = createMemo(() => {
    if (activePanel()) return "panel"
    if (sidebarOpen() && sidebarVisible()) return "sidebar"
    if (selectedTerminal()) return "terminal"
    if (sidebarVisible()) return "sidebar"
  })
  const toggleSidebar = () => {
    // Child sessions force the rail hidden (sidebarVisible), so the toggle is
    // a no-op there — without it, pressing the key silently rewrote the shared
    // sidebar preference for every root session while nothing appeared to change.
    if (data.session.get(props.sessionID)?.parentID) return
    batch(() => {
      const visible = rightPane() === "sidebar"
      void config
        .update((draft) => {
          draft.session = { ...draft.session, sidebar: visible ? "hide" : "auto" }
        })
        .catch(toast.error)
      setSidebarOpen(!visible)
      if (!visible && activePanel()) panels.close()
      if (!visible && selectedTerminal()) void sessions.selectTerminal(props.sessionID, null).catch(toast.error)
    })
  }
  const focusSession = () => {
    if (fullscreen()) return
    // Permission prompts replace the input, so returning focus must not depend on it.
    if (activePane() === "right") renderer.currentFocusedRenderable?.blur()
    setActivePane("session")
    prompt.current?.focus()
  }
  const focusRightPane = () => {
    setActivePane("right")
    if (activePanel()) {
      panelNode?.focus()
      return
    }
    if (rightPane() === "sidebar") {
      sidebarScroll?.focus()
      return
    }
    focusTerminal?.()
  }
  const onFocused = () => {
    const current = renderer.currentFocusedRenderable
    if (rightPane() !== "sidebar" && within(current, rightNode)) setActivePane("right")
    if (!fullscreen() && within(current, sessionNode)) setActivePane("session")
  }
  renderer.on(CliRenderEvents.FOCUSED_RENDERABLE, onFocused)
  onCleanup(() => renderer.off(CliRenderEvents.FOCUSED_RENDERABLE, onFocused))
  createEffect(() => {
    if (fullscreen()) focusRightPane()
  })
  createEffect(() => {
    if (rightPane() !== "terminal" && rightPane() !== "panel") setActivePane("session")
  })
  createEffect(() => {
    if (!restoreTerminalFocus() || selectedTerminal()) return
    setRestoreTerminalFocus(false)
    focusSession()
  })
  Keymap.createLayer(() => ({
    mode: "global",
    enabled: () =>
      (rightPane() === "terminal" || rightPane() === "sidebar" || activePanel() !== undefined) &&
      dialog.stack.length === 0 &&
      !media.viewer(),
    commands: [
      {
        id: "pane.focus.left",
        title: t(lang(), "frame.focusSession"),
        enabled: () => !fullscreen(),
        run: focusSession,
      },
      {
        id: "pane.focus.right",
        title: t(lang(), "frame.focusRight"),
        run: focusRightPane,
      },
    ],
  }))

  // While the sidebar owns the right pane, the keyboard scrolls it: the rail is
  // otherwise mouse-only. Priority keeps these above transcript navigation.
  Keymap.createLayer(() => ({
    mode: "global",
    priority: 10,
    enabled: () =>
      activePane() === "right" && rightPane() === "sidebar" && dialog.stack.length === 0 && !media.viewer(),
    commands: [
      { bind: "up,k", title: t(lang(), "frame.sidebarUp"), group: "Sidebar", run: () => sidebarScroll?.scrollBy(-1) },
      { bind: "down,j", title: t(lang(), "frame.sidebarDown"), group: "Sidebar", run: () => sidebarScroll?.scrollBy(1) },
      { bind: "pageup", title: t(lang(), "frame.sidebarPageUp"), group: "Sidebar", run: () => sidebarScroll?.scrollBy(-10) },
      {
        bind: "pagedown",
        title: t(lang(), "frame.sidebarPageDown"),
        group: "Sidebar",
        run: () => sidebarScroll?.scrollBy(10),
      },
      { bind: "home", title: t(lang(), "frame.sidebarTop"), group: "Sidebar", run: () => sidebarScroll?.scrollTo(0) },
      {
        bind: "end",
        title: t(lang(), "frame.sidebarBottom"),
        group: "Sidebar",
        run: () => sidebarScroll?.scrollTo(Infinity),
      },
    ],
  }))

  // Pane management stays reachable from either input scope.
  Keymap.createLayer(() => ({
    mode: "global",
    commands: [
      {
        id: "session.sidebar.toggle",
        title: rightPane() === "sidebar" ? "Hide sidebar" : "Show sidebar",
        group: "Session",
        palette: true,
        bind: false,
        run: () => {
          toggleSidebar()
          dialog.clear()
        },
      },
      ...(sessions.available()
        ? [
            {
              id: "terminal.toggle",
              title: rightPane() === "terminal" ? "Hide terminal pane" : "Show terminal pane",
              group: "Session",
              palette: true as const,
              bind: false as const,
              run: () => {
                dialog.clear()
                if (rightPane() === "terminal") {
                  focusSession()
                  void sessions.selectTerminal(props.sessionID, null).catch(toast.error)
                  return
                }
                void sessions
                  .refresh(props.sessionID)
                  .then(async () => {
                    const terminal = sessions.get(props.sessionID).terminals.at(-1)
                    if (terminal) return sessions.selectTerminal(props.sessionID, terminal.id)
                    await sessions.newTerminal(props.sessionID)
                  })
                  .catch(terminalError)
              },
            },
            {
              id: "terminal.select",
              title: t(lang(), "terminals.select"),
              group: "Session",
              palette: true as const,
              bind: false as const,
              run: () => {
                dialog.clear()
                if (fullscreen()) panels.close()
                focusSession()
                showTerminals?.()
                void sessions.refresh(props.sessionID).catch(terminalError)
              },
            },
            {
              id: "terminal.close",
              title: t(lang(), "frame.closeTerminal"),
              group: "Session",
              palette: true as const,
              bind: false as const,
              enabled: rightPane() === "terminal",
              run: () => {
                dialog.clear()
                focusSession()
                void sessions.selectTerminal(props.sessionID, null).catch(toast.error)
              },
            },
            {
              id: "session.terminal",
              title: t(lang(), "frame.newTerminal"),
              group: "Session",
              palette: true as const,
              bind: false as const,
              slash: { name: "terminal" },
              run: async () => {
                dialog.clear()
                await sessions.newTerminal(props.sessionID).catch(terminalError)
              },
            },
          ]
        : []),
    ],
  }))

  // The keys stay off while the media viewer covers the panes they would change.
  Keymap.createLayer(() => ({
    mode: "global",
    enabled: () => !media.viewer(),
    bindings: [
      "session.sidebar.toggle",
      ...(sessions.available() ? ["terminal.toggle", "terminal.select", "terminal.close", "session.terminal"] : []),
    ],
  }))

  return (
    <box
      flexGrow={1}
      minWidth={0}
      minHeight={0}
      flexDirection="row"
      position="relative"
      onMouseDrag={paneResize.onMouseDrag}
      onMouseDragEnd={finishPaneResize}
      onMouseUp={finishPaneResize}
    >
      <HarnessRefineNotifier sessionID={props.sessionID} />
      <box
        id="session-pane"
        ref={(value: BoxRenderable) => (sessionNode = value)}
        flexGrow={1}
        flexBasis={0}
        minWidth={0}
        minHeight={0}
        position={fullscreen() ? "absolute" : "relative"}
        visible={!fullscreen()}
        width={fullscreen() ? Math.max(0, panels.width() - paneResize.size()) : undefined}
        height="100%"
        onSizeChange={function () {
          setSessionWidth(this.width)
        }}
      >
        <InteractivityProvider enabled={activePane() === "session" && !fullscreen()}>
          <Session
            scrollRef={(value) => (sessionScroll = value)}
            verticalTabsWidth={props.verticalTabsWidth}
            promptMuted={activePane() !== "session"}
            sidebarVisible={rightPane() === "sidebar"}
            sidebarDocked={sidebarDockable()}
            onToggleSidebar={toggleSidebar}
            terminals={sessions.available()}
            visibleTerminalID={rightPane() === "terminal" ? selectedTerminal()?.id : undefined}
            onTerminalPicker={(show) => (showTerminals = show)}
            width={sessionWidth()}
          />
        </InteractivityProvider>
        <Show when={activePane() === "right"}>
          <box
            position="absolute"
            left={0}
            top={0}
            width="100%"
            height="100%"
            zIndex={1}
            onMouseScroll={(event) => {
              if (!sessionScroll || sessionScroll.isDestroyed) return
              const viewport = sessionScroll.viewport
              if (event.x < viewport.x || event.x >= viewport.x + viewport.width) return
              if (event.y < viewport.y || event.y >= viewport.y + viewport.height) return
              // Keep the focus-only click guard, but let the transcript handle its own wheel events.
              event.stopPropagation()
              sessionScroll.processMouseEvent(new MouseEvent(sessionScroll, event))
            }}
            // Consume the release before revealing permission buttons underneath.
            onMouseUp={() => {
              if (paneResize.resizing() || resizeRelease) return
              focusSession()
            }}
          />
        </Show>
      </box>
      <Show when={rightPane() === "terminal" || rightPane() === "panel" || (rightPane() === "sidebar" && sidebarDockable())}>
        <box
          ref={(value: BoxRenderable) => (rightNode = value)}
          flexShrink={0}
          width={
            fullscreen() ? availableWidth() : rightPane() === "sidebar" ? sidebarWidth() : paneResize.size()
          }
          minWidth={0}
          minHeight={0}
        >
          <Show
            when={rightPane() === "sidebar"}
            fallback={
              <Show
                keyed
                when={activePanel()}
                fallback={
                  <Show keyed when={selectedTerminal()?.id}>
                    {(ptyID) => (
                      <TerminalPane
                        ptyID={ptyID}
                        resizing={paneResize.resizing()}
                        autoFocus={restoreTerminalFocus() || sessions.shouldFocus(ptyID)}
                        onAutoFocus={() => {
                          sessions.clearFocus(ptyID)
                          setRestoreTerminalFocus(false)
                        }}
                        onFocusRequest={(value) => (focusTerminal = value)}
                        onDisconnect={() => setRestoreTerminalFocus(true)}
                      />
                    )}
                  </Show>
                }
              >
                {(item) => (
                  <PanelHost
                    panel={item}
                    width={fullscreen() ? availableWidth() : paneResize.size()}
                    focused={activePane() === "right"}
                    onFocus={focusRightPane}
                    onTarget={(node) => {
                      panelNode = node
                      if (node) {
                        focusRightPane()
                        return
                      }
                      setActivePane("session")
                    }}
                  />
                )}
              </Show>
            }
          >
            <Sidebar
              sessionID={props.sessionID}
              width={sidebarWidth()}
              focused={activePane() === "right" && rightPane() === "sidebar"}
              scrollRef={(node) => (sidebarScroll = node)}
            />
          </Show>
        </box>
      </Show>
      <Show when={!fullscreen() && (rightPane() === "terminal" || rightPane() === "panel") && availableWidth() >= 3}>
        <PaneResizeHandle resize={paneResize} left={availableWidth() - paneResize.size() - 1} highlight="right" />
      </Show>
      <Show when={rightPane() === "sidebar" && !sidebarDockable()}>
        <box
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          alignItems="flex-end"
          backgroundColor={RGBA.fromInts(0, 0, 0, 70)}
        >
          <Sidebar
              sessionID={props.sessionID}
              width={sidebarWidth()}
              focused={activePane() === "right" && rightPane() === "sidebar"}
              scrollRef={(node) => (sidebarScroll = node)}
            />
        </box>
      </Show>
    </box>
  )
}

function within(node: Renderable | null | undefined, root: Renderable | undefined) {
  if (!root) return false
  for (let current = node; current; current = current.parent) {
    if (current === root) return true
  }
  return false
}
