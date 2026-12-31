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
const STEPS = ["Connect", "Validate", "More", "Name", "Ready"] as const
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
        title="What should I call you?"
        subtitle="Only used for EVO's greeting; you can change it later."
        placeholder="Name (optional)"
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
          { label: "Connect a provider", hint: "/connect", run: connect },
          { label: "Use free models", hint: "start now", run: () => setStep("validating") },
          { label: "Skip for now", run: skip },
        ]
      case "validating":
        return [
          ...(failed() ? [{ label: "Try again", run: () => setStep("connect") }] : []),
          { label: validated() ? "Continue" : "Skip validation", run: () => setStep("add") },
        ]
      case "add":
        return [
          { label: "Continue", run: () => setStep("name") },
          { label: "Connect another provider", run: connect },
          { label: "Skip", run: () => setStep("ready") },
        ]
      case "name":
        return [
          { label: "Set a name", run: openName },
          { label: "Skip", run: () => setStep("ready") },
        ]
      case "ready":
        return [
          { label: "Start coding", run: finish },
          { label: "Change name", run: openName },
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
        return "Connect a provider, or start with the free models"
      case "validating":
        return failed() ? "I could not confirm the connection" : "Checking your connection"
      case "add":
        return connections() > 0 ? `${connections()} provider connection${connections() === 1 ? "" : "s"} ready` : "More providers?"
      case "name":
        return "What should I call you?"
      case "ready":
        return name() ? `Ready when you are, ${name()}` : "Ready when you are"
    }
  }

  return (
    <box flexGrow={1} alignItems="center" justifyContent="center" paddingLeft={2} paddingRight={2}>
      <box width="100%" maxWidth={72}>
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={theme.text.base}>
            <b>Welcome to EVO</b>
          </text>
          <text fg={theme.text.muted} onMouseUp={skip}>
            esc skip
          </text>
        </box>
        <box height={1} flexShrink={0} />
        <box flexDirection="row" gap={1} flexWrap="wrap">
          <For each={STEPS}>
            {(label, index) => (
              <text
                fg={index() <= STEP_INDEX[step()] ? theme.text.base : theme.text.muted}
                wrapMode="none"
              >
                {index() === STEP_INDEX[step()] ? "●" : index() < STEP_INDEX[step()] ? "✓" : "○"} {label}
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
                    {validated() ? "Connected" : "Waiting for the provider…"}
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
                  ? `${connections()} provider connection${connections() === 1 ? "" : "s"} · ${models().length} models`
                  : `Free models · ${models().length} available`}
              </text>
              <text fg={theme.text.muted}>
                Type a message below, use /models to switch, /help for every command.
              </text>
              <text fg={theme.text.muted}>RLM is opt-in per session with /rlm.</text>
            </box>
          </Match>
          <Match when={step() === "connect" || step() === "add" || step() === "name"}>
            <box height={1} flexShrink={0} />
            <text fg={theme.text.muted} wrapMode="word">
              {step() === "connect"
                ? "EVO talks to any OpenAI-compatible or native provider; free OpenCode models work without a key."
                : step() === "add"
                  ? "You can connect more now or later from /connect."
                  : "A name is optional and stays on this machine."}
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
          <text fg={theme.text.muted}>↑↓ choose · enter select</text>
        </Show>
      </box>
    </box>
  )
}
