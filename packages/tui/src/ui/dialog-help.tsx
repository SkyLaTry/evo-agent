import { createMemo, For } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { Keymap } from "../context/keymap"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { DialogHeader, DialogLayout, useDialog } from "./dialog"
import { useConfig } from "../config"
import { t } from "../i18n"

// Same intent order as the slash palette, then anything a plugin added.
const GROUP_ORDER = ["Session", "Agent", "System", "Integration", "Commands"]

type HelpEntry = {
  group: string
  name: string
  aliases?: string[]
  description?: string
}

export function DialogHelp() {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const shortcuts = Keymap.useShortcuts()
  const commands = Keymap.useCommands()
  const data = useData()
  const location = useLocation()
  const dimensions = useTerminalDimensions()
  let list: ScrollBoxRenderable | undefined

  const entries = createMemo<HelpEntry[]>(() => [
    ...commands().flatMap((command) => {
      const slash = command.slash
      if (!slash) return []
      return [
        {
          group: command.group ?? "Commands",
          name: slash.name,
          aliases: slash.aliases,
          description: command.description ?? command.title,
        },
      ]
    }),
    // Server session commands (/goal, /automation, /init, MCP prompts) ride the
    // same "Commands" group here as in the slash autocomplete.
    ...(data.location.command.list(location.current) ?? []).map((command) => ({
      group: "Commands",
      name: command.name,
      description: command.description,
    })),
  ])
  const nameWidth = createMemo(() => Math.max(1, ...entries().map((entry) => entry.name.length)))
  const groups = createMemo(() => {
    const rank = (group: string) => {
      const index = GROUP_ORDER.indexOf(group)
      return index === -1 ? GROUP_ORDER.length : index
    }
    const sorted = [...entries()].sort(
      (a, b) => rank(a.group) - rank(b.group) || a.name.localeCompare(b.name),
    )
    const grouped = new Map<string, HelpEntry[]>()
    for (const entry of sorted) {
      const items = grouped.get(entry.group) ?? []
      items.push(entry)
      grouped.set(entry.group, items)
    }
    return [...grouped.entries()]
  })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: t(lang(), "dialog.closeHelp"), group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: t(lang(), "dialog.closeHelp"), group: "Dialog", run: () => dialog.clear() },
      { bind: "up", title: t(lang(), "dialog.scrollHelpUp"), group: "Dialog", run: () => list?.scrollBy(-1) },
      { bind: "down", title: t(lang(), "dialog.scrollHelpDown"), group: "Dialog", run: () => list?.scrollBy(1) },
      { bind: "pageup", title: t(lang(), "dialog.pageHelpUp"), group: "Dialog", run: () => list?.scrollBy(-10) },
      { bind: "pagedown", title: t(lang(), "dialog.pageHelpDown"), group: "Dialog", run: () => list?.scrollBy(10) },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title={t(lang(), "help.title")} closeLabel="esc/enter" />}
      footer={{ actions: { primary: [{ title: "ok", key: "enter", onTrigger: () => dialog.clear() }] } }}
      legacyFooter={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={3}
            paddingRight={3}
            backgroundColor={theme.background.action.primary.focused}
            onMouseUp={() => dialog.clear()}
          >
            <text fg={theme.text.action.primary.focused}>ok</text>
          </box>
        </box>
      }
    >
      <text fg={theme.text.muted}>
        Press {shortcuts.get("command.palette.show")} for the full action palette, or type one of these commands:
      </text>
      <scrollbox
        ref={(node: ScrollBoxRenderable) => (list = node)}
        height={Math.max(4, Math.min(18, dimensions().height - 12))}
        scrollbarOptions={{ visible: false }}
      >
        <For each={groups()}>
          {([group, items]) => (
            <box>
              <text fg={theme.text.muted}>
                <b>{group.toUpperCase()}</b>
              </text>
              <For each={items}>
                {(entry) => (
                  <box flexDirection="row" gap={1}>
                    <text fg={theme.text.base}>
                      {`/${entry.name}`.padEnd(nameWidth() + 2)}
                      <span style={{ fg: theme.text.muted }}>
                        {entry.aliases?.length ? entry.aliases.map((alias) => ` /${alias}`).join("") : ""}
                      </span>
                    </text>
                    <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={1} minWidth={0}>
                      {entry.description ?? ""}
                    </text>
                  </box>
                )}
              </For>
            </box>
          )}
        </For>
      </scrollbox>
    </DialogLayout>
  )
}
