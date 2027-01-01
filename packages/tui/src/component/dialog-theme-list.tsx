import { DialogSelect, type DialogSelectRef } from "../ui/dialog-select"
import { useThemes } from "../context/theme"
import { EVO_THEME } from "../theme"
import { useDialog } from "../ui/dialog"
import { useConfig } from "../config"
import { t } from "../i18n"
import { onCleanup } from "solid-js"

/** `onClose` returns to the caller, e.g. Settings, instead of closing every dialog. */
export function DialogThemeList(props: { onClose?: () => void }) {
  const themes = useThemes()
  const config = useConfig()
  const lang = () => config.data.language
  const options = Object.keys(themes.all())
    .sort((a, b) => {
      if (a === EVO_THEME) return -1
      if (b === EVO_THEME) return 1
      return a.localeCompare(b, undefined, { sensitivity: "base" })
    })
    .map((value) => ({
      title: value,
      value: value,
      description: value === themes.selected ? "current" : value === EVO_THEME ? "EVO default" : undefined,
    }))
  const dialog = useDialog()
  let confirmed = false
  let ref: DialogSelectRef<string>
  const initial = themes.selected

  onCleanup(() => {
    if (!confirmed) themes.set(initial)
  })

  return (
    <DialogSelect
      title={t(lang(), "themeList.title")}
      searchInTitle
      titlePlaceholder={t(lang(), "themeList.search")}
      options={options}
      current={initial}
      onCancel={props.onClose}
      onMove={(opt) => {
        themes.set(opt.value)
      }}
      onSelect={(opt) => {
        themes.set(opt.value)
        confirmed = true
        if (props.onClose) return props.onClose()
        dialog.clear()
      }}
      ref={(r) => {
        ref = r
      }}
      onFilter={(query) => {
        if (query.length === 0) {
          themes.set(initial)
          return
        }

        const first = ref.filtered[0]
        if (first) themes.set(first.value)
      }}
    />
  )
}
