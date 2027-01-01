import { Plugin } from "@opencode/plugin/tui"
import { RGBA, TextAttributes } from "@opentui/core"
import { For, Show, createSignal } from "solid-js"
import { formatCountdown, formatDurationMs, parseTimerDuration, timerStore, type Timer } from "../../timer"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { useToast } from "../../ui/toast"
import { SidebarHeading } from "./section"
import { useConfig } from "../../config"
import { t } from "../../i18n"

/** A clickable `[label]` button: stops mouse propagation so it never selects whatever is behind it. */
function TimerButton(props: { label: string; fg: RGBA; onTrigger: () => void }) {
  const [hover, setHover] = createSignal(false)
  return (
    <box
      onMouseOver={() => setHover(true)}
      onMouseOut={() => setHover(false)}
      onMouseMove={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseUp={(event) => {
        event.stopPropagation()
        props.onTrigger()
      }}
    >
      <text
        fg={props.fg}
        attributes={hover() ? TextAttributes.BOLD : undefined}
        wrapMode="none"
        selectable={false}
      >
        {`[${props.label}]`}
      </text>
    </box>
  )
}

/**
 * The countdown rail: one coloured `[t-:hh:mm]` / `[t-:mm:ss]` row per active
 * timer, with the instruction it will run. Lives in the sidebar's footer rail
 * next to the pet and disappears entirely while no timer is active. Each row
 * carries clickable `[edit]` and `[stop]` buttons: edit reschedules the
 * countdown (and instruction), stop cancels it.
 */
export function SidebarTimer(props: { context: Plugin.Context }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const dialog = useDialog()
  const toast = useToast()
  const timers = timerStore.timers
  const now = timerStore.now

  const edit = (timer: Timer) => {
    dialog.replace(() => (
      <DialogPrompt
        title={`Edit timer — ${formatCountdown(timer.endsAt - now())} left`}
        subtitle={t(lang(), "timer.placeholder")}
        value={`${formatDurationMs(timer.durationMs)}${timer.instruction ? ` ${timer.instruction}` : ""}`}
        onCancel={() => dialog.clear()}
        onConfirm={(input) => {
          const parsed = parseTimerDuration(input ?? "")
          if (!parsed) {
            toast.show({ message: "usage: 5m|60s|1h instruction", variant: "warning" })
            return
          }
          timerStore.reschedule(timer.id, parsed.ms, parsed.rest || undefined)
          toast.show({ message: t(lang(), "timer.rescheduled", { time: formatCountdown(parsed.ms) }), variant: "info" })
          dialog.clear()
        }}
      />
    ))
  }

  return (
    <Show when={timers().length > 0}>
      <box>
        <SidebarHeading title="Timer" theme={theme} color={theme.text.feedback.warning.base} />
        <For each={timers()}>
          {(timer) => (
            <box flexDirection="row" gap={1}>
              <text fg={theme.text.feedback.warning.base} wrapMode="none" flexShrink={0}>
                {`[t-:${formatCountdown(timer.endsAt - now())}]`}
              </text>
              <Show when={timer.instruction}>
                <text fg={theme.text.muted} wrapMode="none" truncate>
                  {timer.instruction}
                </text>
              </Show>
              <TimerButton label={t(lang(), "timer.edit")} fg={theme.text.muted} onTrigger={() => edit(timer)} />
              <TimerButton label={t(lang(), "timer.stop")} fg={theme.text.feedback.error.base} onTrigger={() => timerStore.stop(timer.id)} />
            </box>
          )}
        </For>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "evo.sidebar.timer",
  setup(context) {
    context.ui.slot({
      append: "sidebar.footer",
      render: (props) => <SidebarTimer context={context} />,
    })
  },
})