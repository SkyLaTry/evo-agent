import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, For, Show } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { TodoItem } from "../../component/todo-item"
import { sessionTodos } from "../../util/todo"
import { Keymap } from "../../context/keymap"
import { useSidebarFocused } from "../../context/sidebar-focus"
import { useConfig } from "../../config"
import { t } from "../../i18n"

export function SidebarTodo(props: { context: Plugin.Context; sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const [view, updateView] = props.context.storage.store("view", { initial: { open: true } })
  const [hovered, setHovered] = createSignal(false)
  const focused = useSidebarFocused()
  const toggleable = () => list().length > 2
  const toggle = () => {
    if (!toggleable()) return
    void updateView((draft) => {
      draft.open = !draft.open
    }).catch((error) => console.error("Failed to persist todo sidebar state", error))
  }
  Keymap.createLayer(() => ({
    mode: "global",
    priority: 11,
    enabled: () => focused() && toggleable(),
    commands: [{ bind: "t", title: t(lang(), "sidebar.todoToggle"), group: "Sidebar", run: toggle }],
  }))
  const theme = props.context.theme
  const list = createMemo(() =>
    sessionTodos(
      props.context.data.session.message.list(props.sessionID),
      props.context.data.session.get(props.sessionID)?.revert?.messageID,
    ),
  )
  const remaining = createMemo(
    () => list().filter((item) => item.status === "pending" || item.status === "in_progress").length,
  )

  return (
    <Show when={list().length > 0}>
      <box>
        <box
          flexDirection="row"
          gap={1}
          onMouseOver={() => toggleable() && setHovered(true)}
          onMouseOut={() => setHovered(false)}
          onMouseDown={toggle}
        >
          <Show when={toggleable()}>
            <text fg={theme.text.base} attributes={hovered() ? TextAttributes.UNDERLINE : undefined}>
              {view.open ? "▼" : "▶"}
            </text>
          </Show>
          <text fg={theme.text.base} attributes={hovered() ? TextAttributes.UNDERLINE : undefined}>
            <b>Todo</b>
            <Show when={list().length > 2 && !view.open}>
              <span style={{ fg: theme.text.muted }}> ({remaining()} remaining)</span>
            </Show>
          </text>
        </box>
        <Show when={list().length <= 2 || view.open}>
          <For each={list()}>{(item) => <TodoItem theme={theme} todo={item} />}</For>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.todo",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarTodo context={context} sessionID={props.sessionID} />,
    })
  },
})
