import { createMemo } from "solid-js"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { getScrollAcceleration } from "../util/scroll"
import { useConfig } from "../config"
import { Keymap } from "../context/keymap"
import { t } from "../i18n"
import {
  DialogFooter,
  DialogHeader,
  DialogLayout,
  useDialog,
  type DialogFooterAction,
} from "../ui/dialog"

/** Read-only review of the last plan, with approve / revise / cancel actions. */
export function DialogPlanReview(props: { plan: string; onApprove: () => void; onRevise: () => void }) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const config = useConfig().data
  const lang = () => config.language
  const maxHeight = createMemo(() =>
    Math.max(3, Math.min(Math.floor(dimensions().height * 0.6), dimensions().height - 10)),
  )
  const approve = () => {
    dialog.clear()
    props.onApprove()
  }
  const revise = () => {
    dialog.clear()
    props.onRevise()
  }
  const actions = createMemo((): DialogFooterAction[] => [
    { title: t(lang(), "planReview.approve"), key: "a", onTrigger: approve },
    { title: t(lang(), "planReview.revise"), key: "r", onTrigger: revise },
    { title: t(lang(), "common.cancel"), key: "esc", onTrigger: () => dialog.clear() },
  ])
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "a", title: t(lang(), "planReview.approve"), group: "Dialog", run: approve },
      { bind: "r", title: t(lang(), "planReview.revise"), group: "Dialog", run: revise },
    ],
  }))
  return (
    <DialogLayout
      header={<DialogHeader title={t(lang(), "planReview.title")} />}
      footer={{ actions: { primary: actions() } }}
      legacyFooter={<DialogFooter actions={{ primary: actions() }} />}
    >
      <scrollbox
        maxHeight={maxHeight()}
        contentOptions={{ minHeight: 0 }}
        scrollbarOptions={{ visible: false }}
        scrollAcceleration={getScrollAcceleration(config)}
      >
        <text fg={theme.text.base} wrapMode="word">
          {props.plan}
        </text>
      </scrollbox>
      <text fg={theme.text.muted}>{t(lang(), "planReview.proceed")}</text>
    </DialogLayout>
  )
}
