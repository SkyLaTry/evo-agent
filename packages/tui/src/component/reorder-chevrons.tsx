import { TextAttributes } from "@opentui/core"
import { createSignal } from "solid-js"
import { useTheme } from "../context/theme"

/**
 * The up/down reorder buttons beside queued messages: yellow `[▲]` `[▼]` chevrons
 * that move the row through the delivery order. They stop mouse propagation so
 * clicking a chevron never selects the row behind it.
 */
export function ReorderChevrons(props: {
  onUp?: () => void
  onDown?: () => void
  upEnabled?: boolean
  downEnabled?: boolean
}) {
  const theme = useTheme().surface("dialog")
  const [hover, setHover] = createSignal<"up" | "down" | undefined>()

  const button = (dir: "up" | "down", glyph: string, enabled: boolean, onTrigger: (() => void) | undefined) => (
    <box
      onMouseOver={() => setHover(dir)}
      onMouseOut={() => setHover(undefined)}
      onMouseMove={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseUp={(event) => {
        event.stopPropagation()
        if (enabled && onTrigger) onTrigger()
      }}
    >
      <text
        fg={enabled ? theme.text.feedback.warning.base : theme.text.muted}
        attributes={hover() === dir ? TextAttributes.BOLD : undefined}
        wrapMode="none"
        selectable={false}
      >
        {`[${glyph}]`}
      </text>
    </box>
  )

  return (
    <box flexDirection="row">
      {button("up", "▲", props.upEnabled !== false, props.onUp)}
      {button("down", "▼", props.downEnabled !== false, props.onDown)}
    </box>
  )
}