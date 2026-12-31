import { Plugin } from "@opencode/plugin/tui"
import { t } from "../../i18n"
import { useConfig } from "../../config"
import { createMemo, createSignal, Show } from "solid-js"
import { liveContextUsage } from "../../util/session"
import { Gauge, gaugeColor } from "../../component/gauge"
import { DialogUsage } from "../../component/usage"
import { SidebarHeading } from "./section"
import { tint } from "../../theme/color"

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
})

export function SidebarContext(props: { context: Plugin.Context; sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const [hovered, setHovered] = createSignal(false)
  const msg = createMemo(() => props.context.data.session.message.list(props.sessionID))
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const cost = createMemo(() => props.context.data.session.cost(props.sessionID))
  const subagentCost = createMemo(() => {
    const info = session()
    if (!info || info.parentID) return 0
    return Math.max(0, cost() - (info.cost ?? 0))
  })

  const state = createMemo(() =>
    liveContextUsage(
      msg(),
      props.context.data.location.model.list(session()?.location),
      session()?.revert?.messageID,
      session()?.model ? { providerID: session()!.model!.providerID, id: session()!.model!.id } : undefined,
    ),
  )
  // No tok/s row here by design: the only rate in the rail is Activity's
  // live counter beside "working", shown while a step actually streams.
  // A settled rate in Context would be old data posing as a live readout.
  const tone = (percent: number) =>
    gaugeColor(percent, {
      healthy: theme.text.feedback?.success?.base ?? theme.text.muted,
      elevated: theme.text.feedback?.warning?.base ?? theme.text.muted,
      high: tint(
        theme.text.feedback?.warning?.base ?? theme.text.muted,
        theme.text.feedback?.error?.base ?? theme.text.muted,
        0.5,
      ),
      critical: theme.text.feedback?.error?.base ?? theme.text.muted,
    })

  return (
    <Show when={state() || cost() > 0}>
      <box
        onMouseOver={() => setHovered(true)}
        onMouseOut={() => setHovered(false)}
        onMouseUp={() => props.context.ui.dialog.show(() => <DialogUsage />)}
      >
        <SidebarHeading title={t(lang(), "sidebar.context")} theme={theme} color={hovered() ? theme.text.base : undefined} />
        <Show when={state()}>
          {(value) => (
            <>
              {/* Hover swaps the count for the exact `current / max` meter,
                  like the EVO tray peek; unhovered it stays the plain count. */}
              <Show
                when={hovered() && value().contextWindow !== undefined}
                fallback={<text fg={theme.text.muted}>{value().tokens.toLocaleString()} tokens</text>}
              >
                <text fg={theme.text.base}>
                  {value().tokens.toLocaleString()} / {value().contextWindow!.toLocaleString()} tokens
                </text>
              </Show>
              <Show when={value().percent !== undefined}>
                <box flexDirection="row" gap={1}>
                  <Gauge
                    percent={value().percent!}
                    width={20}
                    filled={tone(value().percent!)}
                    empty={theme.text.muted}
                  />
                  <text fg={theme.text.muted}>{value().percent}% used</text>
                </box>
              </Show>
              <Show when={value().cacheHitPercent !== undefined}>
                <text fg={theme.text.muted}>
                  {value().coldStart ? "cold start · 0% cached" : `${value().cacheHitPercent}% cached`}
                </text>
              </Show>
            </>
          )}
        </Show>
        <Show when={cost() > 0}>
          <text fg={theme.text.muted}>{money.format(cost())} spent</text>
          <Show when={subagentCost() > 0}>
            <text fg={theme.text.muted}>{money.format(subagentCost())} subagents</text>
          </Show>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.context",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarContext context={context} sessionID={props.sessionID} />,
    })
  },
})
