import type { RGBA } from "@opentui/core"
import type { JSX } from "solid-js"

/**
 * Sidebar section title with a hairline rule, matching a peer TUI's rail
 * panels: a named group, then the content, with the rule carrying the eye
 * across the column instead of leaving blocks floating in empty space.
 */
export function SidebarHeading(props: {
  title?: string
  theme: { text: { base: RGBA }; border: { base: RGBA } }
  color?: RGBA
  children?: JSX.Element
}) {
  return (
    <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
      {props.title ? (
        <text fg={props.color ?? props.theme.text.base} wrapMode="none">
          <b>{props.title}</b>
        </text>
      ) : null}
      {props.children}
      <box flexGrow={1} height={1} border={["bottom"]} borderColor={props.theme.border.base} />
    </box>
  )
}
