import type { Plugin } from "@opencode/plugin/tui"
import { Goal } from "@opencode/schema/goal"
import { RGBA, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { createEffect, createMemo, createSignal, on, onCleanup, Show, type Accessor } from "solid-js"
import { useConfig } from "../../config"
import { Keymap } from "../../context/keymap"
import { useTheme } from "../../context/theme"
import { DialogFooter, DialogHeader, DialogLayout, type DialogFooterAction } from "../../ui/dialog"
import { getScrollAcceleration } from "../../util/scroll"
import { t } from "../../i18n"

/**
 * The goal `/goal` set on a Session, from the goal plugin's RPC: fetched when the Session changes or the server
 * reconnects, since changes published meanwhile were missed, and kept current from its `changed` events.
 */
export function createGoal(context: Plugin.Context, sessionID: Accessor<string | undefined>) {
  const [goal, setGoal] = createSignal<Goal.State>()
  const rpc = context.client.rpc(Goal.Definition)
  // A change that arrives while a fetch is in flight is newer than its reply, so each change or fetch takes a turn.
  const turn = { value: 0 }
  const load = (id: string) => {
    const current = ++turn.value
    const directory = context.data.session.get(id)?.location.directory
    // A server without the goal plugin answers with an error, and the Session shows no goal.
    void rpc.get({ sessionID: id }, directory ? { location: { directory } } : undefined).then(
      (next) => {
        if (current === turn.value && sessionID() === id) setGoal(next ?? undefined)
      },
      () => undefined,
    )
  }
  onCleanup(
    rpc.events.on("changed", (event) => {
      if (event.data.sessionID !== sessionID()) return
      turn.value++
      setGoal(event.data.goal ?? undefined)
    }),
  )
  onCleanup(
    context.data.on("server.connected", () => {
      const id = sessionID()
      if (id) load(id)
    }),
  )
  createEffect(
    on(sessionID, (id) => {
      setGoal(undefined)
      if (id) load(id)
    }),
  )
  return goal
}

/** The queued-goal gold: badge, queued labels, and queued status share it. */
export const GOAL_GOLD = RGBA.fromHex("#FFC107")

function goalColor(theme: Plugin.Context["theme"], goal: Goal.State) {
  if (goal.queued) return GOAL_GOLD
  if (goal.status === "paused") return theme.text.feedback.warning.base
  if (goal.status === "complete") return theme.text.feedback.success.base
  return theme.text.muted
}

function goalLabel(goal: Goal.State) {
  if (goal.queued) return "goal queued"
  if (goal.status === "paused") return "goal paused"
  if (goal.status === "complete") return "goal met"
  return "goal"
}

/**
 * The goal under the prompt, beside the other session status. Its continuations are hidden from the timeline, so this
 * is where a running goal shows; the objective itself is in the dialog it opens.
 */
export function GoalStatus(props: {
  context: Plugin.Context
  sessionID: string
  goal: Accessor<Goal.State | undefined>
}) {
  const [hovered, setHovered] = createSignal(false)
  const color = (current: Goal.State) =>
    hovered() ? props.context.theme.text.base : goalColor(props.context.theme, current)
  // No badge while the goal is queued: it appears on the input only once the
  // goal message is actually running and active (delivery clears the flag).
  const visible = createMemo(() => {
    const goal = props.goal()
    return goal && !goal.queued ? goal : undefined
  })

  return (
    <Show when={visible()}>
      {(current) => (
        <box
          flexShrink={0}
          onMouseOver={() => setHovered(true)}
          onMouseOut={() => setHovered(false)}
          onMouseUp={() => showGoal(props.context, props.sessionID, props.goal)}
        >
          <text fg={color(current())} wrapMode="none">
            ◎ {goalLabel(current())}
          </text>
        </box>
      )}
    </Show>
  )
}

/** Opens the goal dialog for a Session, or explains how to start one. */
function showGoal(context: Plugin.Context, sessionID: string, goal: Accessor<Goal.State | undefined>) {
  if (!goal()) {
    context.ui.toast.show({ message: "No goal is set. Start one with /goal <objective>.", variant: "info" })
    return
  }
  context.ui.dialog.show(() => <GoalDialog context={context} sessionID={sessionID} goal={goal} />)
}

export function GoalDialog(props: {
  context: {
    ui: {
      dialog: Pick<Plugin.Context["ui"]["dialog"], "clear">
      toast: Pick<Plugin.Context["ui"]["toast"], "show">
    }
    client: {
      session: Pick<Plugin.Context["client"]["session"], "command">
    }
  }
  sessionID: string
  goal: Accessor<Goal.State | undefined>
}) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = useTheme().surface("dialog")
  const config = useConfig().data
  const dimensions = useTerminalDimensions()
  const maxHeight = createMemo(() =>
    Math.max(
      3,
      Math.min(Math.floor(dimensions().height * 0.6), dimensions().height - Math.ceil(dimensions().height / 4) - 8),
    ),
  )
  const [scroll, setScroll] = createSignal<ScrollBoxRenderable>()
  const goal = props.goal
  const run = (text: "pause" | "resume" | "queue" | "clear") => {
    if (text === "clear") props.context.ui.dialog.clear()
    void props.context.client.session.command({ sessionID: props.sessionID, name: "goal", text }).catch((error) =>
      props.context.ui.toast.show({
        title: t(lang(), "goal.updateFailed"),
        message: error instanceof Error ? error.message : String(error),
        variant: "error",
      }),
    )
  }
  const actions = createMemo((): DialogFooterAction[] => {
    const current = goal()
    if (!current) return []
    return [
      ...(current.status === "active" ? [{ title: t(lang(), "goal.pause"), key: "p", onTrigger: () => run("pause") }] : []),
      ...(current.status === "paused" ? [{ title: t(lang(), "goal.resume"), key: "r", onTrigger: () => run("resume") }] : []),
      ...(current.status !== "complete" && !current.queued
        ? [{ title: t(lang(), "goal.queue"), key: "q", onTrigger: () => run("queue") }]
        : []),
      { title: t(lang(), "goal.clear"), key: "x", onTrigger: () => run("clear") },
    ]
  })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "p",
        title: t(lang(), "goal.pause"),
        group: "Dialog",
        enabled: goal()?.status === "active",
        run: () => run("pause"),
      },
      {
        bind: "r",
        title: t(lang(), "goal.resume"),
        group: "Dialog",
        enabled: goal()?.status === "paused",
        run: () => run("resume"),
      },
      {
        bind: "q",
        title: t(lang(), "prompt.queueGoal"),
        group: "Dialog",
        enabled: goal() !== undefined && goal()?.status !== "complete" && !goal()?.queued,
        run: () => run("queue"),
      },
      { bind: "x", title: t(lang(), "goal.clear"), group: "Dialog", enabled: goal() !== undefined, run: () => run("clear") },
      ...["up", "k"].map((bind) => ({ bind, title: t(lang(), "goal.scrollUp"), group: "Dialog", run: () => scroll()?.scrollBy(-1) })),
      ...["down", "j"].map((bind) => ({
        bind,
        title: t(lang(), "goal.scrollDown"),
        group: "Dialog",
        run: () => scroll()?.scrollBy(1),
      })),
      { bind: "pageup", title: t(lang(), "execute.prevPage"), group: "Dialog", run: () => scroll()?.scrollBy(-maxHeight()) },
      { bind: "pagedown", title: t(lang(), "execute.nextPage"), group: "Dialog", run: () => scroll()?.scrollBy(maxHeight()) },
      { bind: "home", title: t(lang(), "goal.scrollToTop"), group: "Dialog", run: () => scroll()?.scrollTo(0) },
      { bind: "end", title: t(lang(), "goal.scrollToBottom"), group: "Dialog", run: () => scroll()?.scrollTo(Infinity) },
    ],
  }))

  return (
    <Show when={goal()}>
      {(current) => (
        <DialogLayout
          header={<DialogHeader title={t(lang(), "goal.title")} />}
          footer={{ actions: { primary: actions() } }}
          legacyFooter={<DialogFooter actions={{ primary: actions() }} />}
        >
          <scrollbox
            ref={setScroll}
            maxHeight={maxHeight()}
            contentOptions={{ minHeight: 0 }}
            scrollbarOptions={{ visible: false }}
            scrollAcceleration={getScrollAcceleration(config)}
          >
            <box gap={1}>
              <text fg={theme.text.base}>{current().objective}</text>
              <box>
                <text fg={goalColor(theme, current())} wrapMode="none">
                  ◎{" "}
                  {current().queued
                    ? "Queued"
                    : current().status === "active"
                      ? "Active"
                      : current().status === "paused"
                        ? "Paused"
                        : "Met"}
                </text>
                <Show when={current().reason}>{(reason) => <text fg={theme.text.muted}>{reason()}</text>}</Show>
              </box>
            </box>
          </scrollbox>
        </DialogLayout>
      )}
    </Show>
  )
}
