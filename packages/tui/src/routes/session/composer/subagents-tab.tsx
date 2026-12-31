import { createMemo, For, Show, createEffect, createSignal, onMount, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { TextAttributes, ScrollBoxRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { SessionTurn } from "@opencode/util/session-turn"
import type { SessionInfo } from "@opencode/client"
import { useRoute, useRouteData } from "../../../context/route"
import { useData } from "../../../context/data"
import { useClient } from "../../../context/client"
import { useTheme } from "../../../context/theme"
import { useStorage } from "../../../context/storage"
import { Locale } from "../../../util/locale"
import { Keymap } from "../../../context/keymap"
import { useConfig } from "../../../config"
import { t } from "../../../i18n"
import { OneCellSpinner } from "../../../component/one-cell-spinner"
import { BLOCK_LOW_COMET } from "../../../ui/one-cell-motion"
import { useComposerTab } from "./context"
import { withTimestampedFallback } from "@opencode/util/session-title-fallback"
import { ownedJobs, sessionFamily } from "../../../util/session"

interface SubagentEntry {
  sessionID: string
  agent: string
  title: string
  status: string
  // Running jobs in its tree. A subagent stays active while any of them runs.
  jobs: string[]
  current: boolean
  prefix: string
}

const subagentTabMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

export function SubagentsTab(props: { sessionID: string }) {
  const renderer = useRenderer()
  const route = useRouteData("session")
  const data = useData()
  const client = useClient()
  const theme = useTheme()
  const navigate = useRoute().navigate
  const composer = useComposerTab()
  const shortcuts = Keymap.useShortcuts()
  const config = useConfig().data
  const lang = () => config.language

  const session = createMemo(() => data.session.get(props.sessionID))
  const [store, setStore] = createStore({ selected: 0 })
  // The session route remounts on navigation, so the filter lives in TUI memory and only ctrl+a changes it.
  const [filter, updateFilter] = useStorage().memory("subagents-filter", { initial: { active: true } })

  const entries = createMemo<SubagentEntry[]>(() => {
    if (!composer.active("subagents")) return []
    const current = session()
    if (!current) return []

    const jobs = data.job.list(data.session.root(current.id))
    const result = sessionFamily<SessionInfo>(data.session.list(), current.id).map(
      ({ session, prefix }): SubagentEntry => {
        const title = withTimestampedFallback(session)
        const agentMatch = title.match(/@(\w+) subagent/)
        return {
          sessionID: session.id,
          agent: session.agent
            ? Locale.titlecase(session.agent)
            : agentMatch
              ? Locale.titlecase(agentMatch[1])
              : "Subagent",
          title: agentMatch ? title.replace(agentMatch[0], "").trim() || title : title,
          status: data.session.status(session.id),
          jobs: ownedJobs(jobs, session.id, (id) => data.session.get(id)?.parentID).map((job) => job.id),
          current: session.id === route.sessionID,
          prefix,
        }
      },
    )

    return result.filter((entry) => filter.active === (entry.status === "running" || entry.jobs.length > 0))
  })

  // Only tick while a subagent runs or holds jobs: an idle list costs nothing.
  // 500 ms matches the footer readout and the Activity rail.
  const [now, setNow] = createSignal(Date.now())
  createEffect(() => {
    if (!entries().some((entry) => entry.status === "running" || entry.jobs.length > 0)) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    onCleanup(() => clearInterval(timer))
  })

  // Rolling live-rate trackers, one per child session.
  const childRates = new Map<
    string,
    { stepID: string; tracker: ReturnType<typeof SessionTurn.createLiveRateTracker> }
  >()

  // Child transcripts are not loaded by the tab itself; sync running ones once
  // so their turn counts are real, then the event stream keeps them current.
  const synced = new Set<string>()
  createEffect(() => {
    if (!composer.active("subagents")) return
    for (const entry of entries()) {
      if (entry.status !== "running" || synced.has(entry.sessionID)) continue
      synced.add(entry.sessionID)
      void data.session.message.sync(entry.sessionID).catch(() => synced.delete(entry.sessionID))
    }
  })

  let selectedSessionID = ""
  let wasActive = false
  let scroll: ScrollBoxRenderable | undefined

  const selectedEntry = createMemo(() => entries()[store.selected])

  createEffect(() => {
    const active = composer.active("subagents")
    if (!active) {
      if (wasActive) {
        selectedSessionID = ""
        setStore("selected", 0)
      }
      wasActive = false
      return
    }
    const list = entries()
    if (selectedSessionID !== route.sessionID && list.length > 0) {
      const currentIdx = list.findIndex((e) => e.current)
      const next = currentIdx >= 0 ? currentIdx : 0
      selectedSessionID = route.sessionID
      setStore("selected", next)
      const scrollCurrentIntoView = () => scrollToIndex(next, true)
      scrollCurrentIntoView()
      // The remounted scrollbox finishes layout on the next frame and resets its scroll position.
      renderer.requestAnimationFrame(() => renderer.requestAnimationFrame(scrollCurrentIntoView))
    }
    wasActive = true
    if (store.selected >= list.length) moveTo(Math.max(0, list.length - 1))
  })

  function moveTo(next: number, center = false) {
    setStore("selected", next)
    scrollToIndex(next, center)
  }

  function scrollToIndex(index: number, center: boolean) {
    if (!scroll) return
    if (center) {
      scroll.scrollTo(Math.max(0, index - Math.floor(scroll.viewport.height / 2)))
      return
    }
    if (index >= scroll.scrollTop + scroll.viewport.height) {
      scroll.scrollTo(index - scroll.viewport.height + 1)
    }
    if (index < scroll.scrollTop) {
      scroll.scrollTo(index)
      if (index === 0) scroll.scrollTo(0)
    }
  }

  onMount(() => {
    const cleanup = composer.register({
      id: "subagents",
      label: "Subagents",
      hints: () => {
        const entry = selectedEntry()
        return [
          ...(entry && (entry.status === "running" || entry.jobs.length > 0)
            ? [{ label: "interrupt", shortcut: shortcuts.get("composer.subagent.interrupt") ?? "" }]
            : []),
          {
            label: `show ${filter.active ? "inactive" : "active"}`,
            shortcut: shortcuts.get("composer.subagent.toggle-activity") ?? "",
          },
        ]
      },
    })
    onCleanup(cleanup)
  })

  Keymap.createLayer(() => ({
    mode: "composer",
    enabled: () => composer.active("subagents"),
    priority: 1,
    commands: [
      {
        id: "composer.subagent.up",
        title: t(lang(), "subagents.prev"),
        group: "Composer",
        run() {
          if (store.selected === 0) {
            composer.close()
            return
          }
          moveTo(store.selected - 1, true)
        },
      },
      {
        id: "composer.subagent.down",
        title: t(lang(), "subagents.next"),
        group: "Composer",
        run() {
          const list = entries()
          if (list.length === 0) return
          moveTo((store.selected + 1) % list.length, true)
        },
      },
      {
        id: "composer.subagent.select",
        title: t(lang(), "subagents.navigate"),
        group: "Composer",
        run() {
          const entry = entries()[store.selected]
          if (entry) navigate({ type: "session", sessionID: entry.sessionID })
        },
      },
      {
        id: "composer.subagent.toggle-activity",
        title: t(lang(), "subagents.toggleActive"),
        group: "Composer",
        bind: "ctrl+a",
        run() {
          updateFilter((draft) => (draft.active = !draft.active))
          setStore("selected", 0)
          scroll?.scrollTo(0)
        },
      },
      {
        id: "composer.subagent.interrupt",
        title: t(lang(), "subagents.interrupt"),
        group: "Composer",
        run() {
          const entry = selectedEntry()
          if (!entry) return
          if (entry.status === "running") void client.api.session.interrupt({ sessionID: entry.sessionID })
          entry.jobs.forEach((id) => void client.api.experimental.job.cancel({ id }))
        },
      },
    ],
  }))

  return (
    <Show when={composer.active("subagents")}>
      <scrollbox scrollbarOptions={{ visible: false }} maxHeight={5} ref={(r: ScrollBoxRenderable) => (scroll = r)}>
        <Show
          when={entries().length > 0}
          fallback={<text fg={theme.text.muted}> No {filter.active ? "active" : "inactive"} subagents</text>}
        >
          <For each={entries()}>
            {(entry, index) => {
              const active = createMemo(() => index() === store.selected)
              const cost = createMemo(() => data.session.cost(entry.sessionID))
              const running = createMemo(() => entry.status === "running" || entry.jobs.length > 0)
              // Real substeps: every LLM step of the child appends one assistant
              // message, live via session.step.started, so this tracks the work
              // instead of the single user message that started it.
              const steps = createMemo(
                () => data.session.message.list(entry.sessionID).filter((item) => item.type === "assistant").length,
              )
              // Live generation rate of the child's current step, rolling
              // windowed the same way as the Activity rail; degrades to
              // nothing on bad reads. One tracker per child, reset when its
              // step changes.
              const tps = createMemo(() => {
                if (!running()) return undefined
                try {
                  const last = data.session.message.list(entry.sessionID).findLast(
                    (message) => message.type === "assistant",
                  )
                  if (!last || !last.time) return undefined
                  // Live only while the child's step is still streaming: a
                  // completed step's settled rate must not replay while the
                  // child runs tools or jobs.
                  if (last.time.streamed !== undefined || last.time.completed !== undefined) return undefined
                  let rateEntry = childRates.get(entry.sessionID)
                  if (!rateEntry || rateEntry.stepID !== last.id) {
                    const tracker = SessionTurn.createLiveRateTracker()
                    childRates.set(entry.sessionID, { stepID: last.id, tracker })
                    return undefined
                  }
                  rateEntry.tracker.note(SessionTurn.estimateLiveTokens(last), now())
                  return rateEntry.tracker.rate(now())
                } catch {
                  return undefined
                }
              })
              // Blocked on the user: a permission request or a question form.
              const waiting = createMemo(
                () =>
                  (data.session.permission.list(entry.sessionID)?.length ?? 0) +
                    (data.session.form.list(entry.sessionID, data.session.get(entry.sessionID)?.location)?.length ??
                      0) >
                  0,
              )
              const status = createMemo(() => {
                const parts: string[] = []
                if (cost() > 0) parts.push(subagentTabMoney.format(cost()))
                if (steps() > 0) parts.push(`${steps()} step${steps() === 1 ? "" : "s"}`)
                const rate = tps()
                if (rate !== undefined) parts.push(`${rate.toFixed(1)} tps`)
                if (waiting()) parts.push("waiting")
                if (entry.jobs.length > 0) parts.push(`${entry.jobs.length} job${entry.jobs.length === 1 ? "" : "s"}`)
                if (entry.status === "running") parts.push("Running")
                return parts.join(" · ")
              })
              return (
                <box
                  flexDirection="row"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={
                    active()
                      ? theme.background.action.primary.focused
                      : entry.current
                        ? theme.background.action.primary.selected
                        : theme.background.action.primary.base
                  }
                  onMouseMove={() => setStore("selected", index())}
                  onMouseUp={() => {
                    setStore("selected", index())
                    navigate({ type: "session", sessionID: entry.sessionID })
                  }}
                >
                  <box flexGrow={1} minWidth={0} flexDirection="row">
                    <text
                      fg={
                        active()
                          ? theme.text.action.primary.focused
                          : entry.current
                            ? theme.text.action.primary.selected
                            : theme.text.action.primary.base
                      }
                      attributes={active() ? TextAttributes.BOLD : undefined}
                      wrapMode="none"
                    >
                      {entry.prefix}
                      {entry.agent}: {entry.title}
                    </text>
                  </box>
                  <Show when={running()}>
                    <box marginRight={1} flexShrink={0}>
                      <OneCellSpinner
                        animation={BLOCK_LOW_COMET}
                        color={
                          active()
                            ? theme.text.action.primary.focused
                            : entry.status === "running"
                              ? theme.text.subagent
                              : theme.text.feedback.warning.base
                        }
                        animations={config.animations !== false}
                        still="•"
                      />
                    </box>
                  </Show>
                  <Show when={status()}>
                    <text fg={active() ? theme.text.action.primary.focused : theme.text.muted} wrapMode="none">
                      {status()}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </Show>
      </scrollbox>
    </Show>
  )
}
