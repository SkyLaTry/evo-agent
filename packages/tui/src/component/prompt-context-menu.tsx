import { BoxRenderable, MouseButton, type MouseEvent } from "@opentui/core"
import { Portal } from "@opentui/solid"
import { createSignal, For, onCleanup } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useConfig } from "../config"
import { t } from "../i18n"

export type PromptContextMenuAction = { title: string; run: () => void }

/**
 * The composer's right-click menu: a small list positioned at the pointer over the
 * input. Arrow keys and Enter, or the mouse, choose an action; Escape, a right-click
 * or a click outside closes the menu.
 */
export function PromptContextMenu(props: {
  x: number
  y: number
  actions: PromptContextMenuAction[]
  onClose: () => void
}) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const keymap = Keymap.use()
  const [selected, setSelected] = createSignal(0)

  onCleanup(keymap.mode.push("menu"))
  Keymap.createLayer(() => ({
    mode: "menu",
    commands: [
      { bind: "escape,ctrl+c", title: t(lang(), "ctxMenu.close"), group: "Prompt", run: props.onClose },
      { bind: "up", title: t(lang(), "ctxMenu.prevAction"), group: "Prompt", run: () => move(-1) },
      { bind: "down", title: t(lang(), "ctxMenu.nextAction"), group: "Prompt", run: () => move(1) },
      { bind: "return", title: t(lang(), "ctxMenu.runAction"), group: "Prompt", run: runSelected },
    ],
  }))

  const width = () =>
    Math.min(Math.max(...props.actions.map((action) => action.title.length)) + 4, dimensions().width)
  const left = () => Math.max(0, Math.min(props.x, dimensions().width - width()))
  const top = () => Math.max(0, Math.min(props.y, dimensions().height - props.actions.length - 1))

  function move(direction: number) {
    setSelected((value) => (value + direction + props.actions.length) % props.actions.length)
  }

  function runSelected() {
    const action = props.actions[selected()]
    props.onClose()
    action?.run()
  }

  return (
    <Portal
      ref={(container) => {
        if (!(container instanceof BoxRenderable)) return
        // Portal's wrapper must escape root flow, not follow the full-height app.
        container.position = "absolute"
        container.left = 0
        container.top = 0
        container.zIndex = 2600
      }}
    >
      <box
        position="absolute"
        left={0}
        top={0}
        width={dimensions().width}
        height={dimensions().height}
        zIndex={2600}
        onMouseDown={() => props.onClose()}
      >
        <box position="absolute" left={left()} top={top()} flexDirection="column" zIndex={2601}>
          <For each={props.actions}>
            {(action, index) => (
              <box
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={
                  selected() === index()
                    ? theme.background.action.primary.hovered
                    : theme.background.raised.high
                }
                onMouseOver={() => setSelected(index())}
                onMouseDown={(event: MouseEvent) => {
                  if (event.button === MouseButton.RIGHT) props.onClose()
                  event.preventDefault()
                  event.stopPropagation()
                }}
                onMouseUp={(event: MouseEvent) => {
                  event.preventDefault()
                  event.stopPropagation()
                  if (event.button === MouseButton.LEFT) runSelected()
                }}
              >
                <text
                  fg={selected() === index() ? theme.text.action.primary.focused : theme.text.base}
                  wrapMode="none"
                  truncate
                >
                  {action.title}
                </text>
              </box>
            )}
          </For>
        </box>
      </box>
    </Portal>
  )
}