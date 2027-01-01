import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { SessionTurn } from "@opencode/util/session-turn"
import { liveContextUsage } from "../../util/session"
import { Gauge, gaugeColor } from "../../component/gauge"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { useInteractivity } from "../../context/interactivity"
import { stringWidth } from "../../util/string-width"
import { busyCounts, busyTab } from "../../routes/session/composer/tabs"
import { useConfig } from "../../config"
import { tint } from "../../theme/color"
import { useToastOptional } from "../../ui/toast"
import type { SessionMessageAssistant } from "@opencode/client"
import { providerUsageRows } from "../../util/provider-usage"
import { ProviderUsageTree } from "../../component/provider-usage-tree"
import { SplitBorder } from "../../ui/border"
import { t } from "../../i18n"

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
})

export function PromptFooter(props: {
  context: Plugin.Context
  sessionID?: string
  mode: "normal" | "shell"
  showDetails: boolean
  hints?: boolean
  sidebarVisible?: boolean
}) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dimensions = useTerminalDimensions()
  const theme = props.context.theme
  const [liveHovered, setLiveHovered] = createSignal(false)
  const [agentsHovered, setAgentsHovered] = createSignal(false)
  const [commandsHovered, setCommandsHovered] = createSignal(false)
  const [contextHovered, setContextHovered] = createSignal(false)
  const [usagePopover, setUsagePopover] = createSignal(false)
  const [now, setNow] = createSignal(Date.now())
  // Live generation speed needs a moving clock while the readout is hovered.
  createEffect(() => {
    if (!contextHovered()) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    onCleanup(() => clearInterval(timer))
  })
  const providerNames = createMemo(() => {
    const location = props.context.data.location
    const list = location.default ? (location.provider?.list(location.default()) ?? []) : []
    return new Map(list.map((provider) => [provider.id, provider.name]))
  })
  // A malformed receipt must degrade to an empty tree, never take the footer down:
  // the slot boundary latches on the first throw, and one bad message shape would
  // otherwise kill the usage readout (and the live counts beside it) for good.
  const providerRows = createMemo(() => {
    try {
      return providerUsageRows({
        sessions: props.context.data.session.list?.() ?? [],
        messages: (id) =>
          (props.context.data.session.message?.list(id) ?? []).filter(
            (message): message is SessionMessageAssistant => message.type === "assistant",
          ),
      })
    } catch {
      return []
    }
  })
  // Escape closes the popover through the keymap, not a raw renderer hook: while a
  // session runs, the prompt's interrupt binding consumes Escape first (arming the
  // interrupt hides these details on narrow windows), and a consumed key never
  // reaches a useKeyboard listener — the popover would latch open over the readout.
  // The layer is scoped to this component's lifetime by the plugin keymap API.
  // `enabled` on a layer is ignored by this keymap build, so the run guard is
  // what scopes it: closed popovers fall through (return false) instead of
  // eating every Escape in the app.
  props.context.keymap.layer?.(() => ({
    mode: "global",
    priority: 20,
    commands: [
      {
        bind: "escape",
        title: t(lang(), "footer.closeUsage"),
        group: "Prompt",
        // Consume the key only while open: a void return plus stopPropagation
        // ends the dispatch chain here. Without this it continues into the
        // prompt's interrupt binding, which arms on Escape while running and
        // hides the readout this popover was opened from.
        run: (_input, event) => {
          if (!usagePopover()) return false
          event?.stopPropagation()
          setUsagePopover(false)
        },
      },
    ],
  }))
  const counts = createMemo(() =>
    props.sessionID
      ? busyCounts({ data: props.context.data, sessionID: props.sessionID, location: props.context.location })
      : { scripts: 0, images: 0, videos: 0, subagents: 0, shells: 0 },
  )
  const scripts = createMemo(() => label(counts().scripts, "script"))
  const images = createMemo(() => label(counts().images, "image"))
  const videos = createMemo(() => label(counts().videos, "video"))
  const subagents = createMemo(() => label(counts().subagents, "subagent"))
  const shells = createMemo(() => label(counts().shells, "shell"))
  const live = createMemo(() =>
    [scripts(), images(), videos(), subagents(), shells()].filter((item): item is string => Boolean(item)),
  )
  // Rolling live rate, sampled only while the hover detail is shown.
  const liveRate = SessionTurn.createLiveRateTracker()
  let liveRateStep = ""
  const status = createMemo(() => {
    const empty = { context: undefined, cost: 0, subagentCost: 0 }
    try {
      if (!props.sessionID) return empty
      const session = props.context.data.session.get(props.sessionID)
      if (!session) return empty
      const messages = props.context.data.session.message.list(props.sessionID)
      const usage = liveContextUsage(
        messages,
        props.context.data.location.model.list(session.location),
        session.revert?.messageID,
        session.model ? { providerID: session.model.providerID, id: session.model.id } : undefined,
      )
      const last = messages.findLast((message) => message.type === "assistant")
      let tps: number | undefined
      if (contextHovered() && last?.time && last.time.streamed === undefined && last.time.completed === undefined) {
        if (last.id !== liveRateStep) {
          liveRateStep = last.id
          liveRate.reset()
        }
        liveRate.note(SessionTurn.estimateLiveTokens(last), now())
        tps = liveRate.rate(now())
      }
      const totalCost = props.context.data.session.cost(props.sessionID)
      return {
        context: usage
          ? {
              tokens: usage.tokens,
              percent: usage.percent,
              contextWindow: usage.contextWindow,
              cache: usage.cacheHitPercent,
              cold: usage.coldStart,
              tps,
            }
          : undefined,
        cost: totalCost,
        subagentCost: session.parentID ? 0 : Math.max(0, totalCost - (session.cost ?? 0)),
      }
    } catch {
      // A readout must never latch the slot boundary: degrade to no usage.
      return empty
    }
  })
  // EVO: RLM is a per-session mode stored in session metadata (`evo.rlm`).
  // The chip is shown only while on, so the default footer stays upstream-exact.
  // Optional: the footer also renders in contexts without a toast provider.
  const toast = useToastOptional()
  const rlm = createMemo(
    () => props.sessionID !== undefined && props.context.data.session.get(props.sessionID)?.metadata?.["evo.rlm"] === true,
  )
  const toggleRlm = async () => {
    const sessionID = props.sessionID
    if (!sessionID) return
    // session.update replaces metadata wholesale: fetch the freshest copy
    // first so a stale client snapshot cannot drop keys written meanwhile.
    const fresh = await props.context.client.session.get({ sessionID }).catch(() => undefined)
    // Never merge into the stale client snapshot: a failed fetch means the
    // update could silently drop keys written meanwhile, so abort instead.
    if (!fresh) {
      toast?.show({ message: t(lang(), "footer.rlmLoadFailed"), variant: "error" })
      return
    }
    const session = fresh
    await props.context.client.session
      .update({
        sessionID,
        metadata: { ...(session.metadata ?? {}), "evo.rlm": session.metadata?.["evo.rlm"] !== true },
      })
      .catch((error: unknown) => toast?.error(error))
  }
  // Prompt hints read as disabled while the session does not own input, e.g. while a side panel is focused.
  const interactive = useInteractivity()
  const shortcut = (id: string) => props.context.keymap.shortcuts(id)[0]
  // The sidebar already shows context and cost, so the composer only repeats them without it.
  const showContext = () => props.sidebarVisible !== true
  const showGauge = () => showContext() && status().context?.percent !== undefined && dimensions().width >= 40
  const contextLabel = () => {
    const current = status().context
    if (!current) return undefined
    if (current.percent === undefined) return current.tokens.toLocaleString()
    return `${current.percent}%`
  }
  const contextDetails = () => {
    const current = status().context
    if (!showContext() || !current) return []
    return [
      // Hover meter: exact `current / max` when the window is known.
      current.contextWindow !== undefined
        ? `${current.tokens.toLocaleString()} / ${current.contextWindow.toLocaleString()} tokens`
        : `${current.tokens.toLocaleString()} tokens`,
      current.tps === undefined ? undefined : `${current.tps.toFixed(1)} tok/s`,
      current.cache === undefined ? undefined : current.cold ? "cold start · 0% cached" : `${current.cache}% cached`,
      status().subagentCost > 0 ? `${money.format(status().subagentCost)} sub` : undefined,
    ].filter((item): item is string => Boolean(item))
  }
  const layout = createMemo(() => {
    const hints = props.hints !== false
    const command = hints ? shortcut("command.palette.show") : undefined
    const core = [showContext() ? contextLabel() : undefined, status().cost > 0 ? money.format(status().cost) : undefined]
      .filter((item): item is string => Boolean(item))
    const extras = contextDetails()
    if (core.length === 0 && extras.length === 0)
      return {
        usage: [] as string[],
        core: new Set<string>(),
        shortcuts: hints && dimensions().width >= 44,
        agents: hints && dimensions().width >= 44 && shortcut("agent.list") !== undefined,
      }
    const next = promptFooterLayout({
      width: Math.max(0, dimensions().width - 8 - (showGauge() ? 9 : 0)),
      core,
      extras,
      shortcuts: command ? [`[${command} commands]`] : [],
      agentShortcut: hints ? shortcut("agent.list") : undefined,
    })
    return { ...next, core: new Set(core) }
  })
  const commandsVisible = () => props.showDetails && layout().shortcuts
  const separator = () => live().length > 0 || rlm() || commandsVisible()
  const visibleUsage = () =>
    contextHovered() ? layout().usage : layout().usage.filter((item) => layout().core.has(item))
  const gaugeTone = () =>
    gaugeColor(status().context?.percent ?? 0, {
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
    <>
    <Switch>
      <Match when={props.mode === "normal"}>
        <box
          flexDirection="row"
          gap={1}
          flexShrink={props.showDetails && layout().usage.length > 0 ? 0 : 1}
          minWidth={0}
        >
          <Show when={live().length > 0}>
            <box
              flexShrink={0}
              onMouseOver={() => setLiveHovered(true)}
              onMouseOut={() => setLiveHovered(false)}
              onMouseUp={() => props.context.keymap.dispatch("session.child.first", busyTab(counts()))}
            >
              <text fg={liveHovered() ? theme.text.base : theme.text.muted} wrapMode="none">
                <Show when={shortcut("session.child.first")}>
                  {(value) => <span style={{ fg: theme.text.base }}>{value()} </span>}
                </Show>
                {live().join(" · ")}
              </text>
            </box>
          </Show>
          <Show when={rlm()}>
            <box flexShrink={0} onMouseUp={() => void toggleRlm()}>
              <text fg={theme.text.feedback.success.base} attributes={TextAttributes.BOLD} wrapMode="none">
                RLM ON
              </text>
            </box>
          </Show>
          <Show when={props.showDetails && layout().agents}>
            <FooterHint
              theme={theme}
              label={t(lang(), "footer.agents")}
              shortcut={shortcut("agent.list")}
              hovered={agentsHovered()}
              disabled={!interactive()}
              onHover={setAgentsHovered}
              onPress={() => props.context.keymap.dispatch("agent.list")}
            />
          </Show>
          <Show when={props.showDetails && layout().shortcuts}>
            <FooterHint
              theme={theme}
              label={t(lang(), "footer.commands")}
              shortcut={shortcut("command.palette.show")}
              hovered={commandsHovered()}
              disabled={!interactive()}
              onHover={setCommandsHovered}
              onPress={() => props.context.keymap.dispatch("command.palette.show")}
            />
          </Show>
          <Show when={props.showDetails && layout().usage.length > 0}>
            <box
              flexDirection="row"
              gap={1}
              flexShrink={0}
              onMouseOver={() => setContextHovered(true)}
              onMouseOut={() => setContextHovered(false)}
              onMouseUp={() => setUsagePopover((open) => !open)}
            >
              <Show when={separator()}>
                <text fg={theme.text.muted} wrapMode="none">
                  ·
                </text>
              </Show>
              <Show when={showGauge()}>
                <Gauge
                  percent={status().context!.percent!}
                  width={8}
                  filled={gaugeTone()}
                  empty={theme.text.muted}
                />
              </Show>
              <text fg={theme.text.muted} wrapMode="none">
                {visibleUsage().join(" · ")}
              </text>
            </box>
          </Show>
        </box>
      </Match>
      <Match when={props.mode === "shell"}>
        <text fg={theme.text.base} flexShrink={0}>
          esc{" "}
          <span style={{ fg: theme.text.muted }}>
            {dimensions().width < 44 ? "shell" : "exit shell mode"}
          </span>
        </text>
      </Match>
    </Switch>
    <Show when={usagePopover()}>
      <box
        position="absolute"
        bottom={1}
        right={1}
        width={Math.min(64, Math.max(24, dimensions().width - 4))}
        zIndex={2500}
        {...SplitBorder}
        backgroundColor={theme.background.base}
      >
        <box flexDirection="column" gap={0} paddingLeft={1} paddingRight={1}>
          <text fg={theme.text.base} wrapMode="none">
            <b>Provider usage</b>
          </text>
          <ProviderUsageTree rows={providerRows()} name={(id) => providerNames().get(id) ?? id} bar={10} />
          <text fg={theme.text.muted} wrapMode="none">
            esc close · /usage for the full view
          </text>
        </box>
      </box>
    </Show>
    </>
  )
}

export default Plugin.define({
  id: "opencode.prompt.footer",
  setup(context) {
    context.ui.slot({
      append: "prompt.footer",
      render: (props) => {
        const config = useConfig().data
        return (
          <PromptFooter
            context={context}
            sessionID={props.sessionID}
            mode={props.mode}
            showDetails={props.showDetails}
            sidebarVisible={props.sidebarVisible}
            hints={config.prompt?.hints}
          />
        )
      },
    })
  },
})

function promptFooterLayout(input: {
  width: number
  core: string[]
  extras: string[]
  shortcuts: string[]
  agentShortcut?: string
}) {
  const commands = input.shortcuts.join(" · ")
  const agents = input.agentShortcut ? `[${input.agentShortcut} agents]` : ""
  const both = [commands, agents].filter(Boolean).join(" · ")
  const available = Math.max(0, input.width - Math.min(28, Math.floor(input.width / 2)))
  // Progressively shed lower-priority extras (cache %, tps, subagent breakdown) before hiding core context & cost,
  // then shed the agents hint before the commands hint.
  const candidates: string[][] = []
  for (let keep = input.extras.length; keep >= 0; keep--) {
    const items = [...input.core, ...input.extras.slice(0, keep)]
    if (items.length > 0) candidates.push(items)
  }
  for (const items of candidates) {
    const text = items.join(" · ")
    if (both && agents && stringWidth(`${text} · ${both}`) <= available)
      return { usage: items, shortcuts: true, agents: true }
  }
  for (const items of candidates) {
    const text = items.join(" · ")
    if (commands && stringWidth(`${text} · ${commands}`) <= available)
      return { usage: items, shortcuts: true, agents: false }
  }
  for (const items of candidates) {
    const text = items.join(" · ")
    if (stringWidth(text) <= available) return { usage: items, shortcuts: false, agents: false }
  }
  if (both && agents && stringWidth(both) <= available) return { usage: [], shortcuts: true, agents: true }
  if (commands && stringWidth(commands) <= available) return { usage: [], shortcuts: true, agents: false }
  return { usage: [], shortcuts: false, agents: false }
}

function FooterHint(props: {
  theme: Plugin.Context["theme"]
  label: string
  shortcut?: string
  hovered: boolean
  disabled?: boolean
  onHover: (hovered: boolean) => void
  onPress: () => void
}) {
  return (
    <box
      flexShrink={0}
      onMouseOver={() => props.onHover(true)}
      onMouseOut={() => props.onHover(false)}
      onMouseUp={() => !props.disabled && props.onPress()}
    >
      <text
        fg={props.disabled ? props.theme.text.action.primary.disabled : props.theme.text.muted}
        attributes={props.disabled ? TextAttributes.DIM : props.hovered ? TextAttributes.UNDERLINE : undefined}
        wrapMode="none"
      >
        [
        <Show when={props.hovered && props.shortcut}>
          <span style={{ fg: props.disabled ? props.theme.text.action.primary.disabled : props.theme.text.base }}>
            {props.shortcut}{" "}
          </span>
        </Show>
        {props.label}]
      </text>
    </box>
  )
}

function label(count: number, name: string) {
  if (count === 0) return undefined
  return `${count} ${name}${count === 1 ? "" : "s"}`
}
