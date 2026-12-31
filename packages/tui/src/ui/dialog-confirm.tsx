import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { useConfig, useNewDesigns } from "../config"
import { t } from "../i18n"
import { DialogButtons, DialogHeader, DialogLayout, useDialog } from "./dialog"
import { createStore } from "solid-js/store"
import { Locale } from "../util/locale"

export type DialogConfirmProps = {
  title: string
  message: string
  onConfirm?: () => void
  onCancel?: () => void
  label?: {
    confirm?: string
    cancel?: string
  }
}

const keys = ["cancel", "confirm"] as const

export function DialogConfirm(props: DialogConfirmProps) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const newDesigns = useNewDesigns()
  const [store, setStore] = createStore({
    active: "confirm" as "confirm" | "cancel",
  })

  const choose = (key: "confirm" | "cancel") => {
    if (key === "confirm") props.onConfirm?.()
    if (key === "cancel") props.onCancel?.()
    dialog.clear()
  }

  const toggle = () => setStore("active", store.active === "confirm" ? "cancel" : "confirm")

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: t(lang(), "dialog.confirmSelection"), group: "Dialog", run: () => choose(store.active) },
      { bind: "left", title: t(lang(), "dialog.prevOption"), group: "Dialog", run: toggle },
      { bind: "right", title: t(lang(), "dialog.nextOption"), group: "Dialog", run: toggle },
      { bind: "tab", title: t(lang(), "dialog.nextOption"), group: "Dialog", run: toggle },
      { bind: "shift+tab", title: t(lang(), "dialog.prevOption"), group: "Dialog", run: toggle },
      ...(newDesigns() ? [{ bind: "escape", title: t(lang(), "dialog.cancel"), group: "Dialog", run: () => choose("cancel") }] : []),
    ],
  }))
  return (
    <DialogLayout
      header={<DialogHeader title={props.title} />}
      buttons={
        <DialogButtons
          buttons={keys.map((key) => ({ label: Locale.titlecase(props.label?.[key] ?? key), run: () => choose(key) }))}
          active={keys.indexOf(store.active)}
          onActive={(index) => setStore("active", keys[index]!)}
        />
      }
    >
      <text fg={theme.text.muted}>{props.message}</text>
    </DialogLayout>
  )
}
