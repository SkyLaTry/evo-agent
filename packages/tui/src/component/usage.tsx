import type { ModelInfo, SessionMessageAssistant } from "@opencode/client"
import { GoRefusal } from "@opencode/schema/go-refusal"
import { TextAttributes } from "@opentui/core"
import { useKeyboard } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useData } from "../context/data"
import { useConfig } from "../config"
import { t } from "../i18n"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { SplitBorder } from "../ui/border"
import { Link } from "../ui/link"
import { totalCost, totalTokens, providerUsageRows } from "../util/provider-usage"
import { ProviderUsageTree } from "./provider-usage-tree"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { useToast } from "../ui/toast"
import {
  formatDollars,
  formatDay,
  formatReset,
  goActionLabel,
  goWindowName,
  limitScope,
  modelUsage,
  goLimitLink,
  goLimitName,
  refusalReset,
  retryReset,
  servedByConsole,
  usageLevel,
  type ModelUsage,
} from "../util/usage-limits"

/**
 * The OpenCode Console limits on this location's models. Limits load once; `refresh` reloads them, since spend moves
 * with every request, and keeps showing the ones already loaded meanwhile.
 */
export function useUsageLimits() {
  const data = useData()
  const location = useLocation()
  const ref = () => location.ref ?? data.location.default()
  const providers = createMemo(() => new Map((data.location.provider?.list(ref()) ?? []).map((item) => [item.id, item])))
  const info = () => data.location.usage.limits(ref())
  const usage = (model: ModelInfo) => {
    const value = info()
    return value ? modelUsage(value, model, providers().get(model.providerID)) : undefined
  }
  return {
    /** Undefined until loaded, and null when the location isn't signed in to OpenCode Console. */
    info,
    providers,
    load: (refresh = false) => {
      if (refresh) data.location.usage.invalidate(ref())
      void data.location.usage.sync(ref()).catch(() => undefined)
    },
    models: () => data.location.model.list(ref()) ?? [],
    usage,
    /** The workspace's Go allowance, shown at the top of `/usage`. */
    go: () => info()?.go,
    served: (providerID: string) => servedByConsole(providers().get(providerID)),
    /** Whether OpenCode Console serves the provider, Go included. */
    fromConsole: (providerID: string) => providers().get(providerID)?.integrationID === "opencode",
    /** A paid model OpenCode Console serves without any limit on it. */
    unlimited: (model: ModelInfo) =>
      Boolean(info()) &&
      servedByConsole(providers().get(model.providerID)) &&
      !model.cost.every((cost) => cost.input === 0) &&
      usage(model) === undefined,
  }
}

/** How a model's limits read where they are short on space: nothing while there's plenty left. */
export function limitLabel(usage: ModelUsage | undefined, model: ModelInfo) {
  if (!usage) return undefined
  const level = usageLevel(usage, model)
  if (level === "plenty") return undefined
  if (level === "reached") return { text: "Limit reached", danger: true }
  return { text: `${formatDollars(usage.left)} left`, danger: level === "out" }
}

/**
 * `/usage`: what this machine actually spent and streamed, per provider — the
 * Yodia ChatUsageQuickMenu shape: a provider tree built from local receipts
 * (no account, no console, works for every provider), with Console limits as
 * one labelled group rather than the gate on the whole view.
 */
export function DialogUsage() {
  const limits = useUsageLimits()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const data = useData()
  const config = useConfig()
  const lang = () => config.data.language
  onMount(() => limits.load(true))
  const key = (model: ModelInfo) => `${model.providerID}/${model.id}`
  const local = createMemo(() =>
    providerUsageRows({
      sessions: data.session.list(),
      messages: (id) =>
        data.session.message.list(id).filter((message): message is SessionMessageAssistant => message.type === "assistant"),
    }),
  )
  const consoleRows = createMemo(() =>
    limits
      .models()
      .flatMap((model) => {
        const usage = limits.usage(model)
        return usage ? [{ model, usage, level: usageLevel(usage, model) }] : []
      })
      .toSorted((a, b) => a.model.name.localeCompare(b.model.name)),
  )
  // The Go allowance comes first, above the Console limits.
  const go = createMemo(() => {
    const value = limits.go()
    if (!value) return []
    return GO_WINDOWS.map(([window, title]) => ({ title, value: `go:${window}`, meter: value[window] }))
  })
  // Spend shared between models would look counted twice on every row, so only the selected one shows it.
  const [active, setActive] = createSignal(0)
  const selected = () =>
    consoleRows()[active()] ? key(consoleRows()[active()]!.model) : (go()[0]?.value ?? undefined)
  useKeyboard((event) => {
    if (event.eventType === "release") return
    if (event.name === "up" || event.name === "k")
      setActive((index) => (consoleRows().length === 0 ? 0 : index > 0 ? index - 1 : consoleRows().length - 1))
    else if (event.name === "down" || event.name === "j")
      setActive((index) => (consoleRows().length === 0 ? 0 : index < consoleRows().length - 1 ? index + 1 : 0))
    else if (event.name === "return") {
      const row = consoleRows()[active()]
      if (row) dialog.replace(() => <DialogUsageModel model={row.model} />)
    }
  })
  const resets = () => Math.min(...consoleRows().map((row) => row.usage.resetsAt))

  return (
    <DialogLayout
      header={<DialogHeader title={t(lang(), "usage.title")} />}
      footer={{ actions: { primary: [{ title: t(lang(), "common.close"), onTrigger: () => dialog.clear() }] } }}
    >
      <Show when={local().length > 0} fallback={
        <text fg={theme.text.muted} wrapMode="word">
          No provider usage recorded yet — /connect a provider and send a message.
        </text>
      }>
        <text fg={theme.text.muted} wrapMode="word">
          Recorded locally: {totalTokens(local()).toLocaleString()} tokens · {formatDollars(totalCost(local()))}
        </text>
        <ProviderUsageTree rows={local()} name={(id) => limits.providers().get(id)?.name ?? id} bar={12} />
      </Show>
      <Show when={limits.info()}>
        {(info) => (
          <box flexDirection="column" gap={0}>
            <text fg={theme.text.base} wrapMode="word">
              {info().workspace.name ? `Console: ${info().workspace.name} · ` : "Console: "}
              {consoleRows().length > 0 ? `${go().length > 0 ? "limits reset" : "resets"} ${formatReset(resets())}` : "no limits apply"}
            </text>
            <For each={go()}>
              {(row) => (
                <text fg={row.meter.limited ? theme.text.feedback.error.base : theme.text.muted} wrapMode="word">
                  {row.title} · {Math.round(row.meter.percent)}% used · resets {formatReset(row.meter.resetsAt)}
                </text>
              )}
            </For>
            <For each={consoleRows()}>
              {(row) => (
                <text
                  fg={
                    row.level === "out" || row.level === "reached"
                      ? theme.text.feedback.error.base
                      : consoleRows()[active()] === row
                        ? theme.text.base
                        : theme.text.muted
                  }
                  wrapMode="word"
                  onMouseUp={() => dialog.replace(() => <DialogUsageModel model={row.model} />)}
                >
                  {row.model.name} · {selected() === key(row.model) ? `${formatDollars(row.usage.left)} left` : "limits"}
                </text>
              )}
            </For>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}

/** Every limit on one model, the one setting what's left marked. */
export function DialogUsageModel(props: { model: ModelInfo }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const limits = useUsageLimits()
  const theme = useTheme().surface("dialog")
  const usage = () => limits.usage(props.model)
  const short = () => {
    const value = usage()
    if (!value) return false
    const level = usageLevel(value, props.model)
    return level === "out" || level === "reached"
  }
  const workspace = () => limits.info()?.workspace.name

  return (
    <DialogLayout
      header={
        <DialogHeader
          titleView={
            <text fg={theme.text.base}>
              <span style={{ fg: theme.text.muted }}>Usage › </span>
              {props.model.name}
            </text>
          }
        />
      }
    >
      <Show when={usage()} fallback={<text fg={theme.text.muted}>{t(lang(), "usage.noLimits", { name: props.model.name })}</text>}>
        {(value) => (
          <box gap={1}>
            <box>
              <text fg={short() ? theme.text.feedback.error.base : theme.text.base} attributes={TextAttributes.BOLD}>
                {formatDollars(value().left)} remaining
              </text>
              <text fg={theme.text.muted}>Resets {formatReset(value().resetsAt)}</text>
            </box>
            <box>
              <text fg={theme.text.muted}>Limits</text>
              <For each={value().limits}>
                {(item, index) => (
                  <box>
                    <text fg={theme.text.base}>
                      <span
                        style={{
                          fg:
                            index() > 0
                              ? theme.text.muted
                              : value().reached
                                ? theme.text.feedback.error.base
                                : theme.text.feedback.warning.base,
                        }}
                      >
                        {index() === 0 ? "•" : "-"}{" "}
                      </span>
                      {formatDollars(item.spent)} used of {formatDollars(item.budget.limit)}
                    </text>
                    <box paddingLeft={2}>
                      <text fg={theme.text.muted} wrapMode="word">
                        {limitScope(item.budget, workspace())}
                      </text>
                    </box>
                  </box>
                )}
              </For>
            </box>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}

const GO_WINDOWS = [
  ["rolling", "5-hour"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
] as const

// Each warning shows once per model while OpenCode runs, however many sessions use the model.
const warned = new Set<string>()

/** Reloads limits as the session's turns end, and warns once as the selected model runs low and once at its limit. */
export function useUsageAlerts(sessionID: () => string) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const data = useData()
  const local = useLocal()
  const toast = useToast()
  const keymap = Keymap.use()
  const limits = useUsageLimits()
  onCleanup(
    data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === sessionID() && limits.info()) limits.load(true)
    }),
  )
  createEffect(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    const usage = model && limits.usage(model)
    if (!model || !usage) return
    const level = usageLevel(usage, model)
    if (level === "plenty") return
    const key = `${model.providerID}/${model.id}:${level === "reached" ? "reached" : "low"}`
    if (warned.has(key)) return
    warned.add(key)
    if (level === "reached") {
      toast.show({
        title: t(lang(), "usage.limitReachedName", { name: model.name }),
        message: t(lang(), "usage.resets", { time: formatReset(usage.resetsAt) }),
        variant: "error",
        action: { label: t(lang(), "app.switchModel"), run: () => keymap.dispatch("model.list") },
      })
      return
    }
    toast.show({
      title: t(lang(), "usage.lowBalance", { name: model.name }),
      message: t(lang(), "usage.leftResets", { left: formatDollars(usage.left), resets: formatReset(usage.resetsAt) }),
      variant: "warning",
      action: { label: t(lang(), "app.viewUsage"), run: () => keymap.dispatch("usage.show") },
    })
  })
}

/** Why a turn stopped at a usage limit or for lack of credits, and how to keep going; nothing for other errors. */
export function useLimitNotice(message: () => SessionMessageAssistant) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const limits = useUsageLimits()
  const shortcut = Keymap.useShortcut("model.list")
  return createMemo(() => {
    const value = message()
    const error = value.error
    if (!error) return
    const reset = refusalReset(error) ?? retryReset(error, value.time.completed ?? value.time.created)
    const resets = reset === undefined ? "" : `${t(lang(), "usage.resets", { time: formatReset(reset) })}. `
    const name =
      limits.models().find((item) => item.providerID === value.model.providerID && item.id === value.model.id)?.name ??
      value.model.id
    const go = goNotice(error, resets, limits.fromConsole(value.model.providerID), lang())
    if (go) return { ...go, key: shortcut() ?? "/models" }
    if (error.type === "provider.go-limit")
      return {
        title: `OpenCode Go ${[goLimitName(error), t(lang(), "usage.limitReachedFragment")].filter(Boolean).join(" ")}`,
        body: `${resets}${t(lang(), "usage.switchFree")}`,
        key: shortcut() ?? "/models",
        link: { label: t(lang(), "usage.extraUsage"), href: goLimitLink(error) },
      }
    if (error.type === "provider.model-budget-limit")
      return { title: t(lang(), "usage.modelBudgetTitle", { name }), body: `${resets}${t(lang(), "usage.switchModelWith")}`, key: shortcut() ?? "/models" }
    if (error.type === "provider.budget-limit")
      return {
        title: t(lang(), "usage.limitReached"),
        body: `${resets}${t(lang(), "usage.paidPaused")}`,
        key: shortcut() ?? "/models",
      }
    if (error.status === 402 && limits.served(value.model.providerID))
      return {
        title: t(lang(), "usage.workspaceNoCredits", { workspace: limits.info()?.workspace.name ?? t(lang(), "usage.yourWorkspace") }),
        body: t(lang(), "usage.paidPausedAdmin"),
      }
    return undefined
  })
}

/**
 * A Go refusal, usage limit or empty balance says what happened, when Go comes back, and links the steps OpenCode
 * Console offers in its metadata. Without an offered step it is left to the notice or error line shown before, except
 * that a limit or empty balance names who can take the step.
 */
function goNotice(error: NonNullable<SessionMessageAssistant["error"]>, resets: string, fromConsole: boolean, lang: string | undefined) {
  // Console's free limit says the workspace has Go while this client is still on a free model: the fix is to pick a
  // Go model, not a step in Console's metadata.
  if (error.type === "provider.go-active")
    return { title: t(lang, "usage.goActive"), body: t(lang, "usage.goActiveBody") }
  // Any provider can answer 402 with a body, so only OpenCode Console's own gets Go's wording.
  const funding = error.status === 402 && fromConsole
  if (!funding && error.type !== "provider.go-limit" && error.type !== "provider.go-access") return
  const refusal = GoRefusal.decode(error.response?.body)
  if (!refusal) return
  const plan = GoRefusal.planName(refusal.product)
  const links = [refusal.action, refusal.secondary].flatMap((action) =>
    action ? [{ label: `${goActionLabel(action.kind, plan)}:`, href: action.url }] : [],
  )
  // Console offers no step to a plain member or a service key, only who can take it, so the notice says the same.
  const admin = (text: string) => (links.length > 0 ? "" : `${text} `)
  if (funding) {
    if (refusal.source === undefined || (links.length === 0 && refusal.workspace === undefined)) return
    const title = refusal.source === "go_balance" ? t(lang, "usage.goLimitUsedUp") : t(lang, "usage.balanceEmpty")
    const empty = refusal.source === "go_balance" ? t(lang, "usage.balanceRanOut") : ""
    return {
      title,
      body: `${empty}${admin(t(lang, "usage.adminAddBalance"))}${t(lang, "usage.switchFree")}`,
      links,
    }
  }
  if (error.type === "provider.go-limit") {
    const title = `OpenCode ${plan} ${[goWindowName(refusal.limitName), t(lang, "usage.goLimitReached")].filter(Boolean).join(" ")}`
    if (links.length === 0 && refusal.workspace === undefined) return
    return {
      title,
      body: `${resets}${admin(t(lang, "usage.adminTurnOnBalance"))}${t(lang, "usage.switchFree")}`,
      links,
    }
  }
  if (links.length === 0) return
  const body = (text: string) => ({ body: `${text} ${t(lang, "usage.switchFree")}`, links })
  if (refusal.reason === "ended")
    return { title: t(lang, "usage.planEnded", { plan }), ...body(t(lang, "usage.sessionsUnchanged")) }
  if (refusal.reason === "paused")
    return refusal.resumesAt === undefined
      ? { title: t(lang, "usage.planPaused", { plan }), ...body(t(lang, "usage.resumesEndOfPause")) }
      : {
          title: t(lang, "usage.planPausedUntil", { plan, day: formatDay(refusal.resumesAt) }),
          ...body(t(lang, "usage.resumesThen")),
        }
  if (refusal.reason === "lapsed")
    return {
      title: `OpenCode ${plan} is waiting for its renewal`,
      ...body(
        refusal.action?.kind === "pay"
          ? `${plan} comes back as soon as next month is paid.`
          : `${plan} comes back once the payment method is updated.`,
      ),
    }
  return undefined
}

export function UsageLimitNotice(props: {
  notice: {
    title: string
    body: string
    key?: string
    link?: { label: string; href: string }
    links?: ReadonlyArray<{ label: string; href: string }>
  }
}) {
  const theme = useTheme()
  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>{props.notice.title}</text>
      <text fg={theme.text.muted} wrapMode="word">
        {props.notice.body}
        <Show when={props.notice.key}>
          {(key) => (
            <>
              {" "}
              <span style={{ fg: theme.text.base }}>{key()}</span> to continue.
            </>
          )}
        </Show>
      </text>
      <Show when={props.notice.link}>
        {(link) => (
          <box paddingTop={1}>
            <text fg={theme.text.muted} wrapMode="word">
              {link().label}
            </text>
            <Link href={link().href} fg={theme.text.base} />
          </box>
        )}
      </Show>
      <Show when={props.notice.links?.length}>
        <box paddingTop={1}>
          <For each={props.notice.links}>
            {(link, index) => (
              <box paddingTop={index() > 0 ? 1 : 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  {link.label}
                </text>
                <Link href={link.href} fg={theme.text.base} />
              </box>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}
