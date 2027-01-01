import { Plugin } from "@opencode/plugin/tui"
import { withTimestampedFallback } from "@opencode/util/session-title-fallback"
import { createMemo, For, Show, createSignal, onCleanup } from "solid-js"
import { Locale } from "../../util/locale"
import { useConfig } from "../../config"
import { t } from "../../i18n"
import { SidebarHeading } from "./section"

const AGENT_LIMIT = 6

type AgentEntry = {
  id: string
  agent: string
  title: string
  status: string
  updated: number
}

/** Ambient child-agent list for the current session (EVO sidebar addition). */
export function SidebarAgents(props: { context: Plugin.Context; sessionID: string }) {
  const config = useConfig()
  const lang = () => config.data.language
  const theme = props.context.theme
  const data = props.context.data
  // Finished members leave the rail once they sit idle for over an hour; the
  // minute tick keeps that age filter live without rendering every second.
  const [now, setNow] = createSignal(Date.now())
  {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    onCleanup(() => clearInterval(timer))
  }
  const agents = createMemo<AgentEntry[]>(() =>
    data.session
      .family(props.sessionID)
      .filter((id) => id !== props.sessionID)
      .flatMap((id) => {
        const session = data.session.get(id)
        if (!session) return []
        const full = withTimestampedFallback(session)
        const match = full.match(/@(\w+) subagent/)
        return [
          {
            id,
            agent: session.agent ? Locale.titlecase(session.agent) : match ? Locale.titlecase(match[1]) : "Subagent",
            title: match ? full.replace(match[0], "").trim() || full : full,
            status: data.session.status(id),
            updated: session.time?.updated ?? session.time?.created ?? 0,
          },
        ]
      })
      .filter((entry) => entry.status === "running" || now() - entry.updated < 3_600_000)
      .sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || b.updated - a.updated),
  )
  // Running agents always show; finished ones only fill the remaining slots
  // (newest first), so a long-lived family does not bury the rail under
  // every child it ever spawned.
  const visible = createMemo(() => {
    const all = agents()
    const running = all.filter((agent) => agent.status === "running")
    const finished = all.filter((agent) => agent.status !== "running")
    return [...running.slice(0, AGENT_LIMIT), ...finished.slice(0, Math.max(0, AGENT_LIMIT - running.length))]
  })
  const hidden = createMemo(() => Math.max(0, agents().length - visible().length))
  const running = createMemo(() => agents().filter((agent) => agent.status === "running").length)
  const statusColor = (status: string) => {
    if (status === "running") return theme.text.feedback.warning.base
    return theme.text.feedback.success.base
  }

  return (
    <Show when={agents().length > 0}>
      <box>
        <SidebarHeading title={t(lang(), "agent.title")} theme={theme}>
          <Show when={running() > 0}>
            <text fg={theme.text.feedback.warning.base}>{running()} running</text>
          </Show>
        </SidebarHeading>
        <For each={visible()}>
          {(agent) => (
            <box
              flexDirection="row"
              gap={1}
              minWidth={0}
              onMouseUp={() => props.context.ui.router.navigate({ type: "session", sessionID: agent.id })}
            >
              <text flexShrink={0} fg={statusColor(agent.status)}>
                {agent.status === "running" ? "●" : "✓"}
              </text>
              <text fg={theme.text.base} wrapMode="none" truncate flexGrow={1} flexShrink={1} minWidth={0}>
                {agent.agent}
                <span style={{ fg: theme.text.muted }}> {agent.title}</span>
              </text>
            </box>
          )}
        </For>
        <Show when={hidden() > 0}>
          <text fg={theme.text.muted}>+{hidden()} more</text>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "evo.sidebar.agents",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarAgents context={context} sessionID={props.sessionID} />,
    })
  },
})
