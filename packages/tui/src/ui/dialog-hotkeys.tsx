import { createMemo } from "solid-js"
import { Keymap } from "../context/keymap"
import { DialogSelect } from "./dialog-select"
import { useDialog } from "./dialog"
import { useConfig } from "../config"
import { t } from "../i18n"

const GROUP_ORDER = ["Global", "Session", "Agent", "Prompt", "Dialog", "Autocomplete", "System"]

/** Every reachable command that has a shortcut, grouped like the command palette. */
export function DialogHotkeys() {
  const dialog = useDialog()
  const config = useConfig()
  const lang = () => config.data.language
  const keymap = Keymap.use()
  const commands = Keymap.useCommands()
  const shortcuts = Keymap.useShortcuts()
  const options = createMemo(() => {
    const rank = (group: string | undefined) => {
      const index = group === undefined ? -1 : GROUP_ORDER.indexOf(group)
      return index === -1 ? GROUP_ORDER.length : index
    }
    return commands()
      .flatMap((command) => {
        const id = command.id
        if (!id) return []
        const shortcut = shortcuts.get(id)
        if (!shortcut) return []
        return [
          {
            title: command.title ?? id,
            value: id,
            category: command.group,
            footer: shortcut,
          },
        ]
      })
      .sort((a, b) => rank(a.category) - rank(b.category) || a.title.localeCompare(b.title))
  })
  return (
    <DialogSelect
      title={t(lang(), "hotkeys.title")}
      searchInTitle
      titlePlaceholder={t(lang(), "hotkeys.search")}
      options={options()}
      onSelect={(option) => {
        dialog.clear()
        keymap.dispatch(option.value)
      }}
    />
  )
}
