import { Plugin } from "@opencode/plugin/tui"
import { t } from "../../i18n"
import { useConfig } from "../../config"
import { SessionTurn } from "@opencode/util/session-turn"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { busyCounts } from "../../routes/session/composer/tabs"
import { jobLabel, jobProgress, listedJobs } from "../../util/session"
import { Locale } from "../../util/locale"
import { SidebarHeading } from "./section"

const JOB_LIMIT = 4

/**
 * Ambient in-flight work for the current session, in the spirit of
 * a peer TUI's right-rail Activity feed: live jobs with elapsed time and
 * progress, never a placeholder, and the whole block disappears when nothing
 * is happening.
 */
export function SidebarActivity(props: { context: Plugin.Context; sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const data = props.context.data
  const session = createMemo(() => data.session.get(props.sessionID))
  const messages = createMemo(() => data.session.message.list(props.sessionID))
  const jobs = createMemo(() =>
    listedJobs(data.job.list(props.sessionID), props.sessionID).filter((job) => job.status === "running"),
  )
  const counts = createMemo(() =>
    busyCounts({ data, sessionID: props.sessionID, location: session()?.location }),
  )
  const permissions = createMemo(() => data.session.permission.list(props.sessionID)?.length ?? 0)
  const forms = createMemo(() => data.session.form.list(props.sessionID, session()?.location)?.length ?? 0)
  const running = createMemo(() => data.session.status(props.sessionID) === "running")
  const [now, setNow] = createSignal(Date.now())
  // Only tick while something runs: an idle rail costs nothing. 500 ms matches
  // the footer readout so the live rate ticks at the same cadence.
  createEffect(() => {
    if (jobs().length === 0 && !running()) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    onCleanup(() => clearInterval(timer))
  })
  // Live generation rate of the running model: a rolling 2s window over
  // estimated tokens (same measurement as the footer readout), sampled on
  // each tick. A bad read degrades to nothing instead of latching the row.
  // Only a step that is still streaming has a live rate: a completed step's
  // recorded stream window would replay its settled rate forever while the
  // session runs tools or waits on the provider, posing as tokens flowing.
  const liveRate = SessionTurn.createLiveRateTracker()
  let liveRateStep = ""
  const tps = createMemo(() => {
    if (!running()) return undefined
    try {
      const last = messages().findLast((message) => message.type === "assistant")
      if (!last || !last.time) return undefined
      if (last.time.streamed !== undefined || last.time.completed !== undefined) return undefined
      if (last.id !== liveRateStep) {
        liveRateStep = last.id
        liveRate.reset()
      }
      liveRate.note(SessionTurn.estimateLiveTokens(last), now())
      return liveRate.rate(now())
    } catch {
      return undefined
    }
  })
  // A backing-off session is waiting on the provider, not generating: the retry
  // state lives on the latest assistant message (`session.retry.scheduled`),
  // the same source the transcript's retry row renders. The incomplete-message
  // guard mirrors the live-rate one above, so a completed message's stale retry
  // never keeps the row.
  const retry = createMemo(() => {
    if (!running()) return undefined
    const last = messages().findLast((message) => message.type === "assistant")
    if (!last || !last.time) return undefined
    if (last.time.streamed !== undefined || last.time.completed !== undefined) return undefined
    return last.retry
  })
  const empty = () =>
    !running() && jobs().length === 0 && counts().subagents === 0 && counts().shells === 0 && permissions() === 0 && forms() === 0
  const label = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"}`

  return (
    <Show when={!empty()}>
      <box>
        <SidebarHeading title={t(lang(), "sidebar.activity")} theme={theme} />
        <Show when={running() && retry() === undefined}>
          <box flexDirection="row" gap={1}>
            <text fg={theme.text.feedback.warning.base}>●</text>
            <text fg={theme.text.base}>working</text>
            <Show when={tps()}>
              {(value) => (
                // Gap in the middle: the rate sits apart from the state indicator.
                <text fg={theme.text.feedback.success.base} paddingLeft={4} wrapMode="none">
                  {value().toFixed(1)} tps
                </text>
              )}
            </Show>
          </box>
        </Show>
        <Show when={retry()}>
          {(value) => {
            const seconds = Math.max(0, Math.ceil((value().at - now()) / 1000))
            return (
              <text fg={theme.text.feedback.warning.base} wrapMode="none" truncate>
                ⚠ {seconds > 0 ? t(lang(), "sidebar.retrying", { s: seconds }) : t(lang(), "sidebar.retryDue")} · {t(lang(), "sidebar.attempt", { n: value().attempt })} ·{" "}
                {value().error.message}
              </text>
            )
          }}
        </Show>
        <For each={jobs().slice(0, JOB_LIMIT)}>
          {(job) => {
            const info = () => jobLabel(messages(), job)
            const progress = () => {
              const value = job.progress
              if (!value) return undefined
              const eta = value.etaSeconds === undefined ? undefined : `eta ${Locale.duration(value.etaSeconds * 1000)}`
              const text = [...new Set([jobProgress(value), value.message, eta].filter(Boolean))].join(" · ")
              return text || undefined
            }
            return (
              <box>
                <box flexDirection="row" gap={1}>
                  <text fg={theme.text.feedback.warning.base}>◇</text>
                  <text fg={theme.text.base} wrapMode="none" truncate flexGrow={1} flexShrink={1} minWidth={0}>
                    {info().kind} · {info().title}
                  </text>
                  <text fg={theme.text.muted} flexShrink={0}>
                    {Locale.duration(Math.max(0, now() - job.time.started))}
                  </text>
                </box>
                <Show when={progress()}>
                  {(value) => (
                    <text fg={theme.text.muted} paddingLeft={2} wrapMode="none" truncate>
                      {value()}
                    </text>
                  )}
                </Show>
              </box>
            )
          }}
        </For>
        <Show when={jobs().length > JOB_LIMIT}>
          <text fg={theme.text.muted}>+{jobs().length - JOB_LIMIT} more</text>
        </Show>
        <Show when={counts().subagents > 0}>
          <text fg={theme.text.muted}>{label(counts().subagents, "subagent")}</text>
        </Show>
        <Show when={counts().shells > 0}>
          <text fg={theme.text.muted}>{label(counts().shells, "shell")}</text>
        </Show>
        <Show when={permissions() > 0}>
          <text fg={theme.text.feedback.warning.base}>! {label(permissions(), "permission")} waiting</text>
        </Show>
        <Show when={forms() > 0}>
          <text fg={theme.text.feedback.info.base}>? {label(forms(), "question")} waiting</text>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "evo.sidebar.activity",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarActivity context={context} sessionID={props.sessionID} />,
    })
  },
})
