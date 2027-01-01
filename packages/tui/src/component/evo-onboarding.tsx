import { useRenderer } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import { useConfig } from "../config"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogIntegration } from "./dialog-integration"
import { Spinner } from "./spinner"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { t } from "../i18n"

type Step = "connect" | "validating" | "add" | "name" | "ready"
const STEP_KEYS = [
  "onboarding.step.connect",
  "onboarding.step.validate",
  "onboarding.step.more",
  "onboarding.step.name",
  "onboarding.step.ready",
] as const
const STEP_INDEX: Record<Step, number> = { connect: 0, validating: 1, add: 2, name: 3, ready: 4 }

type Choice = { label: string; hint?: string; run: () => void }

/**
 * First-run onboarding in the Wayland shape: connect, validate, add more,
 * name, ready. Rendered in place of Home so a connect dialog can open over it
 * and return to the same step.
 */
export function EvoxOnboarding(props: { onDone: (result: { name?: string; skipped?: boolean }) => void }) {
  const theme = useTheme()
  const dialog = useDialog()
  const data = useData()
  const location = useLocation()
  const renderer = useRenderer()
  const config = useConfig().data
  const lang = () => config.language
  const dimensions = useTerminalDimensions()
  const [step, setStep] = createSignal<Step>("connect")
  const [selected, setSelected] = createSignal(0)
  const [name, setName] = createSignal<string>()
  const [integration, setIntegration] = createSignal<string>()
  const [validated, setValidated] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const animations = () => config.animations !== false
  const providers = createMemo(() => data.location.provider.list(location.ref) ?? [])
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])
  const connections = createMemo(
    () => (data.location.integration.list(location.ref) ?? []).filter((item) => item.connections.length > 0).length,
  )

  const skip = () => props.onDone({ skipped: true })
  const finish = () => props.onDone({ name: name() })
  const connect = () => {
    dialog.replace(() => (
      <DialogIntegration
        onConnected={(id) => {
          setIntegration(id)
          dialog.clear()
          setStep("validating")
        }}
      />
    ))
  }
  const openName = () => {
    dialog.replace(() => (
      <DialogPrompt
        title={t(lang(), "onboarding.name.heading")}
        subtitle={t(lang(), "onboarding.name.prompt.subtitle")}
        placeholder={t(lang(), "onboarding.name.prompt.placeholder")}
        value={name()}
        onCancel={() => {
          dialog.clear()
          setStep("ready")
        }}
        onConfirm={(value) => {
          setName(value.trim() || undefined)
          dialog.clear()
          setStep("ready")
        }}
      />
    ))
  }

  // Validating: the provider list is live, so a just-connected provider can
  // still be arriving. Free models have nothing to check, so they get a short
  // staged pause instead.
  createEffect(
    on(step, (current) => {
      if (current !== "validating") return
      setValidated(false)
      setFailed(false)
      const started = Date.now()
      let timer: ReturnType<typeof renderer.clock.setTimeout> | undefined
      const check = () => {
        const ready =
          integration() === undefined ||
          providers().some((item) => item.id === integration() || item.integrationID === integration()) ||
          providers().length > 0
        if (ready) {
          timer = renderer.clock.setTimeout(() => setValidated(true), 300)
          timer = renderer.clock.setTimeout(() => setStep("add"), 650)
          return
        }
        if (Date.now() - started > 6_000) {
          setFailed(true)
          return
        }
        timer = renderer.clock.setTimeout(check, 250)
      }
      check()
      onCleanup(() => {
        if (timer) renderer.clock.clearTimeout(timer)
      })
    }),
  )
  createEffect(on(step, () => setSelected(0)))

  const choices = createMemo((): Choice[] => {
    switch (step()) {
      case "connect":
        return [
          { label: t(lang(), "onboarding.connect.provider"), hint: "/connect", run: connect },
          { label: t(lang(), "onboarding.connect.free"), hint: t(lang(), "onboarding.connect.free.hint"), run: () => setStep("validating") },
          { label: t(lang(), "onboarding.connect.skipNow"), run: skip },
        ]
      case "validating":
        return [
          ...(failed() ? [{ label: t(lang(), "onboarding.validating.retry"), run: () => setStep("connect") }] : []),
          { label: validated() ? t(lang(), "onboarding.validating.continue") : t(lang(), "onboarding.validating.skipValidation"), run: () => setStep("add") },
        ]
      case "add":
        return [
          { label: t(lang(), "onboarding.validating.continue"), run: () => setStep("name") },
          { label: t(lang(), "onboarding.add.another"), run: connect },
          { label: t(lang(), "onboarding.add.skip"), run: () => setStep("ready") },
        ]
      case "name":
        return [
          { label: t(lang(), "onboarding.name.set"), run: openName },
          { label: t(lang(), "onboarding.add.skip"), run: () => setStep("ready") },
        ]
      case "ready":
        return [
          { label: t(lang(), "onboarding.ready.start"), run: finish },
          { label: t(lang(), "onboarding.ready.changeName"), run: openName },
        ]
    }
  })

  const move = (delta: number) => {
    const count = choices().length
    if (count === 0) return
    setSelected((value) => (value + delta + count) % count)
  }
  const choose = () => choices()[selected()]?.run()

  Keymap.createLayer(() => ({
    mode: "global",
    enabled: () => dialog.stack.length === 0,
    commands: [
      { bind: "up", title: t(lang(), "onboarding.prevChoice"), group: "Onboarding", run: () => move(-1) },
      { bind: "down", title: t(lang(), "onboarding.nextChoice"), group: "Onboarding", run: () => move(1) },
      { bind: "return", title: t(lang(), "onboarding.chooseStep"), group: "Onboarding", run: choose },
      { bind: "escape", title: t(lang(), "onboarding.skip"), group: "Onboarding", run: skip },
    ],
  }))

  const heading = () => {
    switch (step()) {
      case "connect":
        return t(lang(), "onboarding.connect.heading")
      case "validating":
        return failed() ? t(lang(), "onboarding.validating.failedHeading") : t(lang(), "onboarding.validating.checking")
      case "add":
        return connections() > 0
          ? t(lang(), connections() === 1 ? "onboarding.connections.ready.one" : "onboarding.connections.ready.other", { count: String(connections()) })
          : t(lang(), "onboarding.add.heading")
      case "name":
        return t(lang(), "onboarding.name.heading")
      case "ready":
        return name()
          ? t(lang(), "onboarding.ready.heading.named", { name: name()! })
          : t(lang(), "onboarding.ready.heading")
    }
  }

  return (
    <box flexGrow={1} alignItems="center" justifyContent="center" paddingLeft={2} paddingRight={2}>
      <box width="100%" maxWidth={72}>
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={theme.text.base}>
            <b>{t(lang(), "onboarding.welcome")}</b>
          </text>
          <text fg={theme.text.muted} onMouseUp={skip}>
            {t(lang(), "onboarding.escSkip")}
          </text>
        </box>
        <box height={1} flexShrink={0} />
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={STEP_KEYS}>
            {(key, index) => (
              <text
                fg={index() <= STEP_INDEX[step()] ? theme.text.base : theme.text.muted}
                wrapMode="none"
              >
                {index() === STEP_INDEX[step()] ? "●" : index() < STEP_INDEX[step()] ? "✓" : "○"} {t(lang(), key)}
              </text>
            )}
          </For>
        </box>
        <box height={2} flexShrink={0} />
        <text fg={theme.text.base} wrapMode="word">
          {heading()}
        </text>
        <Switch>
          <Match when={step() === "validating"}>
            <box height={1} flexShrink={0} />
            <Show
              when={failed()}
              fallback={
                <box flexDirection="row" gap={1}>
                  <Spinner color={validated() ? theme.text.feedback.success.base : theme.text.muted}>
                    {validated() ? t(lang(), "onboarding.validating.connected") : t(lang(), "onboarding.validating.waiting")}
                  </Spinner>
                </box>
              }
            >
              <text fg={theme.text.feedback.warning.base}>{t(lang(), "onboarding.noProvider")}</text>
            </Show>
          </Match>
          <Match when={step() === "ready"}>
            <box height={1} flexShrink={0} />
            <box border={["left"]} borderColor={theme.border.base} paddingLeft={2} flexDirection="column">
              <text fg={theme.text.muted}>
                {connections() > 0
                  ? t(lang(), "onboarding.connections.summary", { connections: String(connections()), models: String(models().length) })
                  : t(lang(), "onboarding.free.summary", { models: String(models().length) })}
              </text>
              <text fg={theme.text.muted}>
                {t(lang(), "onboarding.ready.tips")}
              </text>
              <text fg={theme.text.muted}>{t(lang(), "onboarding.ready.rlm")}</text>
            </box>
          </Match>
          <Match when={step() === "connect" || step() === "add" || step() === "name"}>
            <box height={1} flexShrink={0} />
            <text fg={theme.text.muted} wrapMode="word">
              {step() === "connect"
                ? t(lang(), "onboarding.connect.desc")
                : step() === "add"
                  ? t(lang(), "onboarding.add.desc")
                  : t(lang(), "onboarding.name.desc")}
            </text>
          </Match>
        </Switch>
        <box height={2} flexShrink={0} />
        <box flexDirection="column">
          <For each={choices()}>
            {(choice, index) => (
              <box
                flexDirection="row"
                gap={1}
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={index() === selected() ? theme.background.action.primary.focused : undefined}
                onMouseOver={() => setSelected(index())}
                onMouseUp={choice.run}
              >
                <text
                  fg={index() === selected() ? theme.text.action.primary.focused : theme.text.base}
                  wrapMode="none"
                  flexGrow={1}
                >
                  {index() === selected() ? "›" : " "} {choice.label}
                </text>
                <Show when={choice.hint}>
                  <text fg={index() === selected() ? theme.text.action.primary.focused : theme.text.muted}>
                    {choice.hint}
                  </text>
                </Show>
              </box>
            )}
          </For>
        </box>
        <Show when={dimensions().height >= 20 && animations()}>
          <box height={2} flexShrink={0} />
          <text fg={theme.text.muted}>{t(lang(), "onboarding.navHint")}</text>
        </Show>
      </box>
    </box>
  )
}
