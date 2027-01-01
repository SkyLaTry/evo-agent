import { Prompt, type PromptRef } from "../component/prompt"
import { createEffect, createMemo, createSignal, onMount, Show, untrack } from "solid-js"
import { Logo } from "../component/logo"
import { useArgs } from "../context/args"
import { useRouteData } from "../context/route"
import { usePromptRef } from "../context/prompt"
import { useLocal } from "../context/local"
import { useEditorContext } from "../context/editor"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { FormPrompt } from "./session/form"
import { Slot } from "../plugin/render"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useTheme } from "../context/theme"
import { useUpdateNotification } from "../context/update-notification"
import { useExit } from "../context/exit"
import { FadeInText } from "../component/fade-in-text"
import { EvoxSplash } from "../component/evo-splash"
import { useStorageOptional } from "../context/storage"
import { useConfig } from "../config"
import { EvoxOnboarding } from "../component/evo-onboarding"
import { FirstLaunchModels } from "../component/dialog-first-launch"
import { detectLocalModels } from "../util/local-models"
import { t } from "../i18n"

const placeholder = {
  normal: ["Fix a TODO in the codebase", "What is the tech stack of this project?", "Fix broken tests"],
  shell: ["ls -la", "git status", "pwd"],
}

export function Home() {
  const route = useRouteData("home")
  const promptRef = usePromptRef()
  const [ref, setRef] = createSignal<PromptRef | undefined>()
  const [startup, setStartup] = createSignal<string>()
  const args = useArgs()
  const local = useLocal()
  const editor = useEditorContext()
  const data = useData()
  const location = useLocation()
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const config = useConfig().data
  const splashStore = useStorageOptional()?.store("evo-splash", { initial: { seen: false } })
  const showSplash = () =>
    Boolean(splashStore) &&
    config.animations !== false &&
    splashStore![0].seen !== true &&
    dimensions().width >= 60 &&
    dimensions().height >= 18
  const dismissSplash = () => {
    void splashStore?.[1]((draft) => {
      draft.seen = true
    }).catch((error) => console.error("Failed to persist EVO splash state", error))
  }
  const [logoWidth, setLogoWidth] = createSignal(0)
  // Global MCP elicitations can arrive without a session route, so keep them reachable from Home.
  const currentLocation = () => route.location ?? data.location.default()
  const onboardingStore = useStorageOptional()?.store("evo-onboarding", {
    initial: { completed: false, name: undefined as string | undefined },
  })
  const [engaged, setEngaged] = createSignal(false)
  const onboardingDone = () => onboardingStore?.[0].completed === true
  const showOnboarding = () => engaged() && !onboardingDone()
  // Start the first-run flow once the provider lists have loaded, unless an
  // integration is explicitly connected (an existing install) or the user
  // turned it off. Mere model visibility must not skip it: the built-in free
  // models ship with every install, and a running Yodia Smart Router or
  // LM Studio/Ollama peer auto-fills the catalog — a first-timer with those
  // still meets the guidance.
  createEffect(() => {
    if (engaged() || onboardingDone() || config.onboarding === false || showSplash()) return
    if (!onboardingStore) return
    const location = currentLocation()
    if (
      data.location.integration.list(location) === undefined ||
      data.location.provider.list(location) === undefined ||
      data.location.model.list(location) === undefined
    )
      return
    const integrations = data.location.integration.list(location) ?? []
    if (integrations.some((item) => item.connections.length > 0)) {
      void onboardingStore[1]((draft) => {
        draft.completed = true
      }).catch((error) => console.error("Failed to persist onboarding state", error))
      return
    }
    setEngaged(true)
  })
  const finishOnboarding = (result: { name?: string; skipped?: boolean }) => {
    setEngaged(false)
    void onboardingStore?.[1]((draft) => {
      draft.completed = true
      if (result.name) draft.name = result.name
    }).catch((error) => console.error("Failed to persist onboarding state", error))
  }
  // First-launch model gate: when this machine holds no local AI models, the
  // free / local / learn paths come before the provider onboarding continues.
  const modelsGateStore = useStorageOptional()?.store("evo-models-gate", {
    initial: { completed: false },
  })
  const [modelsCheck, setModelsCheck] = createSignal<"pending" | "have" | "none">("pending")
  createEffect(() => {
    // Deferred off the first paint: a disk scan must never delay the TUI, and
    // a detection error must never gate the user (fail open to "have").
    queueMicrotask(() => {
      try {
        setModelsCheck(detectLocalModels().length > 0 ? "have" : "none")
      } catch {
        setModelsCheck("have")
      }
    })
  })
  const showModelsGate = () =>
    modelsCheck() === "none" &&
    config.onboarding !== false &&
    !(modelsGateStore?.[0].completed === true)
  const finishModelsGate = () => {
    void modelsGateStore?.[1]((draft) => {
      draft.completed = true
    }).catch((error) => console.error("Failed to persist model gate state", error))
  }
  const forms = createMemo(() => data.session.form.list("global", currentLocation()) ?? [])
  let sent = false

  // Track only the route location and (when absent) the default location; location.set
  // reads other signals internally and tracking them would re-assert the route location
  // after the user overrides it with /cd. Copy the fields: navigating Home to Home reconciles
  // the route's location object in place, so tracking the object alone misses the change.
  createEffect(() => {
    const target = { ...currentLocation() }
    untrack(() => location.set(target))
  })

  onMount(() => {
    editor.clearSelection()
  })

  const bind = (r: PromptRef | undefined) => {
    setRef(r)
    promptRef.set(r)
    if (!r || route.prompt) return
    const text = args.takePrompt()
    if (!text) return
    r.set({ text, files: [], agents: [], pasted: [] })
    setStartup(text)
  }

  createEffect(() => {
    const composer = ref()
    const prompt = route.prompt
    if (!composer || prompt?.text === undefined) return
    untrack(() => composer.set(prompt))
  })

  // Wait for everything submit needs before auto-submitting --prompt; it runs once.
  createEffect(() => {
    const r = ref()
    const text = startup()
    if (sent) return
    if (!r || !text) return
    if (!local.model.ready || !local.model.catalogReady) return
    if (!local.agent.current() || !local.model.current()) return
    if (r.current.text !== text) return
    sent = true
    r.submit()
  })

  return (
    <Show when={!showSplash()} fallback={<EvoxSplash onDone={dismissSplash} />}>
    <Show when={!showModelsGate()} fallback={<FirstLaunchModels onDone={finishModelsGate} />}>
    <Show when={!showOnboarding()} fallback={<EvoxOnboarding onDone={finishOnboarding} />}>
    <>
      <box
        flexGrow={1}
        alignItems="center"
        paddingLeft={dimensions().width < 44 ? 1 : 2}
        paddingRight={dimensions().width < 44 ? 1 : 2}
      >
        <box flexGrow={1} minHeight={0} />
        <box height={3} minHeight={0} flexShrink={1} />
        <box
          flexShrink={0}
          onSizeChange={function () {
            setLogoWidth(this.width)
          }}
        >
          <Logo />
        </box>
        <box height={1} flexShrink={0} />
        <box flexShrink={0} justifyContent="center">
          <FadeInText fg={theme.text.muted}>{t(config.language, "home.tagline")}</FadeInText>
        </box>
        <box height={1} flexShrink={0} />
        <UpdateNotification width={logoWidth()} />
        <box width="100%" maxWidth={75} zIndex={1000} paddingTop={1} flexShrink={0} position="relative">
          <Prompt ref={bind} placeholders={placeholder} disabled={forms().length > 0} />
        </box>
        {/* Single blank line below the prompt block: the top spacer absorbs
            all leftover height, pinning prompt + footer to the bottom
            instead of stranding a screenful of dark space under the hints. */}
        <box height={1} flexShrink={0} />
      </box>
      <box width="100%" flexShrink={0}>
        <Slot path="home.footer" />
      </box>
      <Show when={forms()[0]?.id} keyed>
        {(_) => {
          const form = forms()[0]
          return form ? (
            <box position="absolute" zIndex={2000} left={0} right={0} bottom={1} paddingLeft={2} paddingRight={2}>
              <box width="100%">
                <FormPrompt form={form} />
              </box>
            </box>
          ) : null
        }}
      </Show>
    </>
    </Show>
    </Show>
    </Show>
  )
}

function UpdateNotification(props: { width: number }) {
  const update = useUpdateNotification()
  const exit = useExit()
  const theme = useTheme()
  const [hovered, setHovered] = createSignal(false)
  const backdrop = () => (hovered() ? theme.background.action.primary.hovered : theme.background.base)
  createEffect(() => {
    update.notification()
    setHovered(false)
  })

  return (
    <Show when={update.notification()} keyed>
      {(state) => {
        const remote = state.source === "server" && state.remote
        return (
          <Show when={!remote || state.type === "available"}>
            <box
              flexShrink={0}
              flexDirection="row"
              justifyContent="center"
              width={props.width}
              maxWidth="100%"
              gap={1}
              backgroundColor={hovered() ? theme.background.action.primary.hovered : undefined}
              onMouseOver={() => setHovered(true)}
              onMouseOut={() => setHovered(false)}
              onMouseUp={() => {
                if (remote) return update.dismiss()
                if (state.type === "installed") return exit()
                update.open?.("notification")
              }}
            >
              <FadeInText fg={theme.text.muted} backdrop={backdrop()}>
                <Show when={!remote}>
                  <span style={{ fg: theme.text.action.primary.selected }}>
                    {state.type === "installed" ? "/exit" : "/update"}
                  </span>
                </Show>
                {remote
                  ? "remote server update available"
                  : state.type === "installed"
                    ? ` restart to use v${state.version}`
                    : ` to install v${state.version}`}
              </FadeInText>
            </box>
          </Show>
        )
      }}
    </Show>
  )
}
