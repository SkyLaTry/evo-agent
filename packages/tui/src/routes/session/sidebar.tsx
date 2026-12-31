import { useData } from "../../context/data"
import { createMemo, Show } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useTheme } from "../../context/theme"
import { useConfig } from "../../config"
import { Slot } from "../../plugin/render"
import { displayLabel, isFallbackTitle } from "@opencode/util/session-title-fallback"
import { TextAttributes } from "@opentui/core"
import "../../component/title-shimmer"

import { getScrollAcceleration } from "../../util/scroll"
import { SESSION_SIDEBAR_WIDTH } from "../../ui/layout"
import { SidebarFocusProvider } from "../../context/sidebar-focus"

export function Sidebar(props: {
  sessionID: string
  focused?: boolean
  width?: number
  scrollRef?: (scroll: ScrollBoxRenderable | undefined) => void
}) {
  const data = useData()
  const theme = useTheme()
  const config = useConfig().data
  const session = createMemo(() => data.session.get(props.sessionID))
  const scrollAcceleration = createMemo(() => getScrollAcceleration(config))
  const label = createMemo(() => (session() ? displayLabel(session()!) : ""))
  const untitled = createMemo(() => isFallbackTitle(session()?.title))
  const created = createMemo(() => {
    const time = session()?.time.created
    if (time === undefined) return undefined
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(time)
  })

  return (
    <Show when={session()}>
      <SidebarFocusProvider focused={props.focused === true}>
      <box
        backgroundColor={theme.background.raised.base}
        width={props.width ?? SESSION_SIDEBAR_WIDTH}
        height="100%"
        paddingTop={1}
        paddingBottom={1}
        paddingLeft={2}
        paddingRight={2}
        position="relative"
      >
        <box flexShrink={0} paddingRight={2} paddingBottom={1}>
          <title_shimmer
            fg={theme.text.base}
            rename={{
              pending: data.session.title.pending(props.sessionID),
              title: label(),
            }}
            enabled={config.animations ?? true}
            backdrop={theme.background.raised.base}
            attributes={
              data.session.title.pending(props.sessionID) && config.animations === false
                ? TextAttributes.DIM
                : TextAttributes.BOLD
            }
          >
            {label()}
          </title_shimmer>
          <Show when={untitled() && created()}>
            {(value) => (
              <text fg={theme.text.muted} wrapMode="none">
                {value()}
              </text>
            )}
          </Show>
        </box>
        <scrollbox
          ref={(node: ScrollBoxRenderable) => props.scrollRef?.(node)}
          focusable
          flexGrow={1}
          minHeight={0}
          scrollAcceleration={scrollAcceleration()}
          // The sidebar only scrolls vertically; a horizontal bar steals a row during initial layout.
          horizontalScrollbarOptions={{ visible: false }}
          verticalScrollbarOptions={{
            // Use the content's reserved right padding instead of changing its width when the bar toggles.
            position: "absolute",
            right: 0,
            top: 0,
            width: 1,
            height: "100%",
            trackOptions: {
              backgroundColor: theme.background.raised.base,
              foregroundColor: theme.scrollbar.base,
            },
          }}
        >
          <box flexShrink={0} gap={1} paddingRight={1}>
            <Slot path="sidebar.content" input={{ sessionID: props.sessionID }} />
          </box>
        </scrollbox>

        <box flexShrink={0} gap={1} paddingTop={1}>
          <Slot path="sidebar.footer" input={{ sessionID: props.sessionID }} />
        </box>
      </box>
      </SidebarFocusProvider>
    </Show>
  )
}
