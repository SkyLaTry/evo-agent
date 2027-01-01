export * as Config from "."

import { createBindingLookup } from "@opentui/keymap/extras"
import { Vcs } from "@opencode/schema/vcs"
import { Schema } from "effect"
import { createContext, createMemo, onCleanup, type JSX, useContext } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { safeWatch } from "../util/watch"
import { existsSync, lstatSync, realpathSync } from "node:fs"
import path from "path"
import { TuiKeybind } from "./keybind"

export interface Interface {
  readonly path?: string
  readonly get: () => Promise<Info>
  readonly update: (update: (draft: any) => void) => Promise<Info>
}

export type Update = Parameters<Interface["update"]>[0]

export const AttentionSoundName = Schema.Literals([
  "default",
  "question",
  "permission",
  "error",
  "done",
  "subagent_done",
  "celebration",
])
export type AttentionSoundName = Schema.Schema.Type<typeof AttentionSoundName>
export type AttentionSoundPaths = Partial<Record<AttentionSoundName, string>>

export const VoiceProvider = Schema.Literals(["edge", "elevenlabs", "voicebox"])
export type VoiceProvider = Schema.Schema.Type<typeof VoiceProvider>

export const AppLanguage = Schema.Literals(["en", "ger"])
export type AppLanguage = Schema.Schema.Type<typeof AppLanguage>

export const MiniWorkSpinner = Schema.Literals([
  "block-soft-slide",
  "block-soft-sweep",
  "block-low-comet",
  "block-low-duet",
  "block-shuttle",
  "block-bridge",
  "block-squeeze",
  "small-toggle",
  "square-toggle",
  "grow-shrink",
  "quadrant-orbit",
  "crosshatch",
  "density-wave",
  "seed",
])
export type MiniWorkSpinner = Schema.Schema.Type<typeof MiniWorkSpinner>

export const Plugin = Schema.Union([
  Schema.String,
  Schema.Struct({
    package: Schema.String.annotate({ description: "Plugin package name or path" }),
    options: Schema.optional(Schema.Record(Schema.String, Schema.Any)).annotate({
      description: "Options passed to the plugin",
    }),
  }),
])

export const DiffSource = Schema.Union([Vcs.Mode, Schema.Literal("turn")])
export type DiffSource = Schema.Schema.Type<typeof DiffSource>

export const CopyMode = Schema.Literals(["manual", "select", "primary", "both"])
export type CopyMode = Schema.Schema.Type<typeof CopyMode>

export function copyMode(config: Pick<Info, "terminal">): CopyMode {
  if (config.terminal?.copy) return config.terminal.copy
  if (process.platform === "win32") return "manual"
  return process.platform === "linux" ? "both" : "select"
}

export const Cursor = Schema.Struct({
  style: Schema.optional(Schema.Literals(["block", "underline", "line", "default"])).annotate({
    description: "Cursor shape. Use 'default' to preserve the terminal setting",
  }),
  blinking: Schema.optional(Schema.Boolean).annotate({
    description: "Whether the cursor blinks. Has no effect when style is 'default'",
  }),
}).annotate({ description: "Terminal cursor settings" })

export const Info = Schema.Struct({
  theme: Schema.optional(
    Schema.Struct({
      name: Schema.optional(Schema.String).annotate({ description: "Theme name" }),
      mode: Schema.optional(Schema.Literals(["system", "dark", "light"])).annotate({
        description: "Color mode; 'system' follows the terminal",
      }),
    }),
  ).annotate({ description: "Color theme settings" }),
  keybinds: Schema.optional(TuiKeybind.KeybindOverrides).annotate({ description: "Custom key bindings" }),
  plugins: Schema.optional(Schema.Array(Plugin)).annotate({
    description: "Ordered plugin enablement directives and external package declarations",
  }),
  leader: Schema.optional(
    Schema.Struct({
      timeout: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
        description: "Time in milliseconds to wait for a key after the leader key",
      }),
    }),
  ).annotate({ description: "Leader key behavior" }),
  scroll: Schema.optional(
    Schema.Struct({
      speed: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0.001))).annotate({
        description: "Distance scrolled per input tick",
      }),
      acceleration: Schema.optional(Schema.Boolean).annotate({
        description: "Accelerate scrolling from repeated input",
      }),
    }),
  ).annotate({ description: "Scrolling behavior" }),
  attention: Schema.optional(
    Schema.Struct({
      notifications: Schema.optional(Schema.Boolean).annotate({ description: "Show system notifications" }),
      sound: Schema.optional(Schema.Boolean).annotate({ description: "Play attention sounds" }),
      volume: Schema.optional(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
      ).annotate({ description: "Attention sound volume from 0 to 1" }),
      sound_pack: Schema.optional(Schema.String).annotate({ description: "Active attention sound pack ID" }),
      sounds: Schema.optional(Schema.Record(AttentionSoundName, Schema.optionalKey(Schema.String))).annotate({
        description: "Sound file overrides by attention event",
      }),
      celebration: Schema.optional(Schema.Boolean).annotate({
        description: "Let the agent play a celebration sound when it reports a success",
      }),
    }),
  ).annotate({ description: "System notification and sound settings" }),
  voice: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean).annotate({ description: "Speak assistant replies" }),
      auto_speak: Schema.optional(Schema.Boolean).annotate({ description: "Speak replies as they finish" }),
      provider: Schema.optional(VoiceProvider).annotate({ description: "Text-to-speech provider" }),
      volume: Schema.optional(
        Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
      ).annotate({ description: "Voice volume from 0 to 1" }),
      mode: Schema.optional(Schema.Literals(["full", "short"])).annotate({
        description: "Voice mode: full reads the final reply aloud; short reads a brief spoken summary instead",
      }),
      edge: Schema.optional(
        Schema.Struct({
          voice: Schema.optional(Schema.String).annotate({ description: "Edge TTS voice name" }),
          speed: Schema.optional(Schema.Finite.check(Schema.isGreaterThan(0))).annotate({
            description: "Speech speed multiplier",
          }),
        }),
      ),
      elevenlabs: Schema.optional(
        Schema.Struct({
          api_key: Schema.optional(Schema.String).annotate({ description: "ElevenLabs API key" }),
          voice_id: Schema.optional(Schema.String).annotate({ description: "ElevenLabs voice ID" }),
          model: Schema.optional(Schema.String).annotate({ description: "ElevenLabs model ID" }),
        }),
      ),
      voicebox: Schema.optional(
        Schema.Struct({
          url: Schema.optional(Schema.String).annotate({ description: "Local Voicebox server URL" }),
          profile: Schema.optional(Schema.String).annotate({ description: "Voicebox voice profile" }),
        }),
      ),
      by_language: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            provider: VoiceProvider,
            edge_voice: Schema.String,
            elevenlabs_voice_id: Schema.String,
            voicebox_profile: Schema.String,
          }),
        ),
      ).annotate({
        description:
          "Per-language voice memory (YODIA-style). Keyed by language code (en, ger); each entry snapshots the provider and voice ids used for that language, so switching language restores the setup that was active there.",
      }),
    }),
  ).annotate({ description: "Text-to-speech voice settings" }),
  language: Schema.optional(AppLanguage).annotate({
    description: "App language: en (English) or ger (German). Applied to the whole app from the point of change onward.",
  }),
  call: Schema.optional(
    Schema.Struct({
      wakeword: Schema.optional(Schema.String).annotate({ description: "Wake word the call listens for" }),
      microphone: Schema.optional(Schema.String).annotate({
        description: "Microphone device id (platform capture name/index); empty uses the system default",
      }),
      persist: Schema.optional(Schema.Boolean).annotate({
        description: "Start a call automatically when the TUI opens (call state is otherwise off at startup)",
      }),
      model: Schema.optional(Schema.String).annotate({
        description: "Path to the local whisper.cpp model file used for wake-word detection and transcription",
      }),
    }),
  ).annotate({ description: "Voice call settings (microphone wake-word listening, local transcription)" }),
  harness: Schema.optional(
    Schema.Struct({
      auto: Schema.optional(Schema.Boolean).annotate({
        description: "Automatically review and refine the continual harness",
      }),
      interval: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
        description: "Model steps between automatic harness reviews",
      }),
      scope: Schema.optional(Schema.Literals(["local", "global"])).annotate({
        description: "Scope automatic harness refinements write to",
      }),
    }),
  ).annotate({ description: "Continual harness automation" }),
  subagent: Schema.optional(
    Schema.Struct({
      model: Schema.optional(Schema.String).annotate({
        description: "Default model for subagents, as providerID/modelID or providerID/modelID#variant",
      }),
    }),
  ).annotate({ description: "Subagent defaults" }),
  onboarding: Schema.optional(Schema.Boolean).annotate({
    description: "Show the first-run onboarding flow",
  }),
  autostart: Schema.optional(Schema.Boolean).annotate({
    description: "Start the EVO background service at login (Linux systemd user unit)",
  }),
  diffs: Schema.optional(
    Schema.Struct({
      source: Schema.optional(DiffSource).annotate({
        description:
          "Initial diff source; defaults to 'branch' (branch and uncommitted changes). 'turn' shows the session's last turn and falls back to 'branch' outside a session",
      }),
      wrap: Schema.optional(Schema.Literals(["word", "none"])).annotate({
        description: "Line wrapping behavior in diff output",
      }),
      tree: Schema.optional(Schema.Boolean).annotate({ description: "Show the diff file tree" }),
      single: Schema.optional(Schema.Boolean).annotate({ description: "Show only the selected file patch" }),
      fullscreen: Schema.optional(Schema.Boolean).annotate({
        description: "Open the diff side panel full screen; remembers the last full screen toggle",
      }),
      view: Schema.optional(Schema.Literals(["auto", "split", "unified"])).annotate({
        description: "Diff layout; 'auto' selects a layout from the available width",
      }),
    }),
  ).annotate({ description: "Diff presentation settings" }),
  terminal: Schema.optional(
    Schema.Struct({
      title: Schema.optional(Schema.Boolean).annotate({ description: "Update the terminal window title" }),
      copy: Schema.optional(CopyMode).annotate({
        description:
          "Copy text manually, or on selection to the clipboard ('select'), the primary selection for middle-click paste ('primary'), or both",
      }),
    }),
  ).annotate({ description: "Terminal integration settings" }),
  prompt: Schema.optional(
    Schema.Struct({
      editor: Schema.optional(Schema.Boolean).annotate({
        description: "Include the active editor file or selection as prompt context",
      }),
      paste: Schema.optional(Schema.Literals(["compact", "full"])).annotate({
        description: "Display large pastes as compact placeholders or full text",
      }),
      image_preview: Schema.optional(Schema.Boolean).annotate({
        description: "Show image attachment previews above the prompt input",
      }),
      hints: Schema.optional(Schema.Boolean).annotate({
        description: "Show the agent and command palette shortcut hints under the prompt input",
      }),
      box: Schema.optional(Schema.Literals(["rounded", "normal"])).annotate({
        description: "Composer frame style: rounded corners or the normal square box",
      }),
    }),
  ).annotate({ description: "Prompt input behavior" }),
  session: Schema.optional(
    Schema.Struct({
      sidebar: Schema.optional(Schema.Literals(["auto", "hide"])).annotate({
        description: "Session sidebar visibility; 'auto' shows it when space permits",
      }),
      scrollbar: Schema.optional(Schema.Boolean).annotate({ description: "Show the session transcript scrollbar" }),
      submit_scroll: Schema.optional(Schema.Literals(["bottom", "keep"])).annotate({
        description: "Jump to the latest message when sending a prompt, or keep the current transcript position",
      }),
      thinking: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide model reasoning by default",
      }),
      grouping: Schema.optional(Schema.Literals(["auto", "none"])).annotate({
        description: "Group related transcript items automatically or render each item separately",
      }),
      verbosity: Schema.optional(Schema.Literals(["low", "medium", "high"])).annotate({
        description:
          "Transcript detail level: low summarizes each run of tools and thoughts, high opens exploration and instruction groups",
      }),
      image_preview: Schema.optional(Schema.Boolean).annotate({
        description: "Show user attachment and tool-result images in the session transcript",
      }),
      tps: Schema.optional(Schema.Boolean).annotate({
        description: "Show output tokens per second while the model streams",
      }),
      markdown: Schema.optional(Schema.Literals(["source", "rendered"])).annotate({
        description: "Show Markdown syntax markers or conceal them in rendered transcript content",
      }),
      new_location: Schema.optional(Schema.Literals(["launch", "inherit"])).annotate({
        description: "Start new sessions in the TUI launch directory or inherit the active session location",
      }),
      permissions: Schema.optional(Schema.Literals(["prompt", "autoaccept"])).annotate({
        description: "Prompt for permission requests or accept them automatically",
      }),
    }),
  ).annotate({ description: "Session transcript presentation settings" }),
  tabs: Schema.optional(
    Schema.Struct({
      mode: Schema.optional(Schema.Literals(["auto", "on", "off"])).annotate({
        description: "Use session tabs always, never, or when the terminal environment supports them",
      }),
      enabled: Schema.optional(Schema.Boolean).annotate({
        description: "Legacy tab toggle; use mode instead",
      }),
      scope: Schema.optional(Schema.Literals(["global", "cwd"])).annotate({
        description: "Share tabs globally or keep a separate set for each working directory",
      }),
      layout: Schema.optional(Schema.Literals(["horizontal", "vertical"])).annotate({
        description: "Show tabs in a horizontal strip or vertical sidebar",
      }),
      indicators: Schema.optional(Schema.Literals(["status", "numbers"])).annotate({
        description: "Show status icons or always show tab numbers",
      }),
    }),
  ).annotate({ description: "Tab strip settings" }),
  mini: Schema.optional(
    Schema.Struct({
      thinking: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide model reasoning",
      }),
      tools: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide tool calls and the assistant text that precedes them",
      }),
      shell_output: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide raw shell tool output",
      }),
      turn_summary: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide the agent, model, and duration summary in scrollback",
      }),
      footer: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide persistent activity, model, usage, and context details in the footer",
      }),
      splash: Schema.optional(Schema.Literals(["show", "hide"])).annotate({
        description: "Show or hide the entry and exit splash banners",
      }),
      work_spinner: Schema.optional(MiniWorkSpinner).annotate({
        description: "Work spinner animation in the Mini footer (default: block-soft-slide)",
      }),
      mono: Schema.optional(Schema.Boolean).annotate({
        description: "Use monochrome ASCII output",
      }),
      replay: Schema.optional(Schema.Boolean).annotate({
        description: "Restore session history on resume and terminal resize",
      }),
      replay_limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
        description: "Maximum number of newest messages restored during replay",
      }),
    }),
  ).annotate({ description: "Mini transcript presentation settings" }),
  debug: Schema.optional(
    Schema.Struct({
      devtools: Schema.optional(Schema.Boolean).annotate({ description: "Show the DevTools debug bar" }),
      timing: Schema.optional(Schema.Boolean).annotate({ description: "Show time-to-first-draw diagnostics" }),
      turn_tokens: Schema.optional(Schema.Union([Schema.Boolean, Schema.Literal("verbose")])).annotate({
        description: "Show per-turn token usage diagnostics, optionally with tool call inputs",
      }),
    }),
  ).annotate({ description: "Debugging settings" }),
  experimental: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)).annotate({
    description: "Experimental features that may change or be removed at any time",
  }),
  animations: Schema.optional(Schema.Boolean).annotate({ description: "Enable interface animations" }),
  pet: Schema.optional(
    Schema.Struct({
      enabled: Schema.optional(Schema.Boolean).annotate({
        description: "Show the animated sidebar pet when there is room",
      }),
      colour: Schema.optional(Schema.String).annotate({
        description: "Pet tint: a named preset from /pet-colour or a #rrggbb hex; unset is the brand green",
      }),
    }),
  ).annotate({ description: "Sidebar pet settings" }),
  highlights: Schema.optional(Schema.Boolean).annotate({
    description: "Show the release highlights once after EVO updates",
  }),
  mouse: Schema.optional(Schema.Boolean).annotate({ description: "Enable terminal mouse capture" }),
  cursor: Schema.optional(Cursor),
})
export type Info = Schema.Schema.Type<typeof Info>

export type Resolved = Omit<
  Info,
  "attention" | "autostart" | "call" | "cursor" | "keybinds" | "language" | "leader" | "mouse" | "session" | "tabs" | "voice"
> & {
  language: AppLanguage
  autostart: boolean
  attention: {
    notifications: boolean
    sound: boolean
    volume: number
    sound_pack: string
    sounds: AttentionSoundPaths
    celebration: boolean
  }
  voice: {
    enabled: boolean
    auto_speak: boolean
    provider: VoiceProvider
    volume: number
    mode: "full" | "short"
    edge: { voice: string; speed: number }
    elevenlabs: { api_key: string; voice_id: string; model: string }
    voicebox: { url: string; profile: string }
    by_language: Record<
      string,
      { provider: VoiceProvider; edge_voice: string; elevenlabs_voice_id: string; voicebox_profile: string }
    >
  }
  call: {
    wakeword: string
    microphone: string
    persist: boolean
    model: string
  }
  keybinds: TuiKeybind.BindingLookupView
  leader: { timeout: number }
  mouse: boolean
  cursor: {
    style: "block" | "underline" | "line" | "default"
    blinking: boolean
  }
  session: Omit<NonNullable<Info["session"]>, "new_location" | "permissions" | "tps"> & {
    new_location: "launch" | "inherit"
    permissions: "prompt" | "autoaccept"
    tps: boolean
  }
  tabs: {
    mode: "auto" | "on" | "off"
    enabled: boolean
    scope: "global" | "cwd"
    layout: "horizontal" | "vertical"
    indicators: "status" | "numbers"
  }
}

export function resolve(
  input: Info,
  options: { terminalSuspend: boolean; environment?: Readonly<Record<string, string | undefined>> },
): Resolved {
  const tabsMode = input.tabs?.mode ?? (input.tabs?.enabled === undefined ? "auto" : input.tabs.enabled ? "on" : "off")
  const environment = options.environment ?? process.env
  const keybinds: TuiKeybind.KeybindOverrides = { ...input.keybinds }
  if (!options.terminalSuspend) {
    keybinds["terminal.suspend"] = "none"
    if (keybinds["input.undo"] === undefined) {
      const inputUndo = TuiKeybind.defaultValue("input.undo")
      keybinds["input.undo"] = ["ctrl+z", ...(typeof inputUndo === "string" ? inputUndo.split(",") : [])]
        .filter((value, index, values) => values.indexOf(value) === index)
        .join(",")
    }
  }

  return {
    ...input,
    language: input.language ?? "en",
    attention: {
      notifications: input.attention?.notifications ?? false,
      // Attention sounds and the celebration sound are on by default (owner
      // request 2027-01-01); users disable them in Settings → attention or
      // per install in cli.json.
      sound: input.attention?.sound ?? true,
      volume: input.attention?.volume ?? 0.4,
      sound_pack: input.attention?.sound_pack ?? "opencode.default",
      sounds: input.attention?.sounds ?? {},
      celebration: input.attention?.celebration ?? true,
    },
    voice: {
      enabled: input.voice?.enabled ?? false,
      auto_speak: input.voice?.auto_speak ?? true,
      provider: input.voice?.provider ?? "edge",
      volume: input.voice?.volume ?? 0.8,
      mode: input.voice?.mode ?? "full",
      edge: {
        voice: input.voice?.edge?.voice ?? "en-US-AriaNeural",
        speed: input.voice?.edge?.speed ?? 1,
      },
      elevenlabs: {
        api_key: input.voice?.elevenlabs?.api_key ?? "",
        voice_id: input.voice?.elevenlabs?.voice_id ?? "21m00Tcm4TlvDq8ikWAM",
        model: input.voice?.elevenlabs?.model ?? "eleven_multilingual_v2",
      },
      voicebox: {
        url: input.voice?.voicebox?.url ?? "http://127.0.0.1:17493",
        profile: input.voice?.voicebox?.profile ?? "",
      },
      by_language: input.voice?.by_language ?? {},
    },
    autostart: input.autostart ?? false,
    call: {
      wakeword: input.call?.wakeword ?? "",
      microphone: input.call?.microphone ?? "",
      persist: input.call?.persist ?? false,
      model: input.call?.model ?? "",
    },
    keybinds: createBindingLookup(TuiKeybind.toBindingConfig(TuiKeybind.parse(keybinds)), {
      bindingDefaults: TuiKeybind.bindingDefaults(),
    }),
    leader: { timeout: input.leader?.timeout ?? 2000 },
    mouse: input.mouse ?? true,
    cursor: {
      style: input.cursor?.style ?? "block",
      blinking: input.cursor?.blinking ?? true,
    },
    session: {
      ...input.session,
      new_location: input.session?.new_location ?? "launch",
      permissions: input.session?.permissions ?? "prompt",
      tps: input.session?.tps ?? true,
    },
    tabs: {
      ...input.tabs,
      mode: tabsMode,
      // herdr sets HERDR_ENV; Herdr.app (herdr-core) panes set HC_TERMINAL_ID instead.
      enabled:
        tabsMode === "on" || (tabsMode === "auto" && environment.HERDR_ENV !== "1" && !environment.HC_TERMINAL_ID),
      scope: input.tabs?.scope ?? "cwd",
      layout: input.tabs?.layout ?? "horizontal",
      indicators: input.tabs?.indicators ?? "status",
    },
  }
}

const ConfigContext = createContext<{
  data: Resolved
  path?: string
  update: Interface["update"]
}>()

export function ConfigProvider(props: {
  config: Resolved
  service?: Interface
  options?: { terminalSuspend: boolean; environment?: Readonly<Record<string, string | undefined>> }
  children: JSX.Element
}) {
  const [config, setConfig] = createStore(props.config)
  const host = props.service
  const apply = (info: Info) => setConfig(reconcile(resolve(info, props.options ?? { terminalSuspend: true })))
  let pending: Promise<unknown> = Promise.resolve()
  // Saves run in order, but only the newest queued save applies its result: applying a superseded one would show
  // an intermediate state (e.g. a theme preview the user moved past) until the queue drains.
  let latest = 0
  // The newest successful result that was skipped. If the newest save then fails, this is what the file holds.
  let skipped: Info | undefined
  const settle = (id: number, info: Info) => {
    if (id !== latest) {
      skipped = info
      return
    }
    skipped = undefined
    apply(info)
  }
  const update: Interface["update"] = async (update) => {
    if (!host) throw new Error("Config updates are not available")
    const id = ++latest
    const save = pending.then(async () => {
      const info = await host.update(update).catch((error) => {
        if (id === latest && skipped) settle(id, skipped)
        throw error
      })
      settle(id, info)
      return info
    })
    pending = save.catch(() => {})
    return save
  }
  const watchers = host?.path
    ? watchFile(host.path, () => {
        const id = latest
        pending = pending
          .then(() => host.get())
          // A save queued after this reload applies a newer state that already includes the file's contents.
          .then((info) => settle(id, info))
          .catch(() => {})
      })
    : []
  onCleanup(() => watchers.forEach((watcher) => watcher?.close()))
  return (
    <ConfigContext.Provider value={{ data: config, path: host?.path, update }}>{props.children}</ConfigContext.Provider>
  )
}

// Editing a symlinked file's target changes nothing in the link's directory, so also watch the target's directory.
function watchFile(file: string, reload: () => void) {
  const watcher = safeWatch(path.dirname(file), reload)
  if (!lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() || !existsSync(file)) return [watcher]
  const target = realpathSync(file)
  if (path.dirname(target) === realpathSync(path.dirname(file))) return [watcher]
  return [
    watcher,
    safeWatch(path.dirname(target), (_event, filename) => {
      if (filename === null || filename === path.basename(target)) reload()
    }),
  ]
}

export function useConfig() {
  const value = useContext(ConfigContext)
  if (!value) throw new Error("ConfigProvider is missing")
  return value
}

/**
 * The configured textarea cursor, replaced only when the cursor config changes. A fresh object on every render effect
 * would restyle the textarea whenever an unrelated prop changes, discarding a style a plugin set on it.
 */
export function useCursorStyle() {
  const config = useConfig()
  return createMemo(() => ({ style: config.data.cursor.style, blinking: config.data.cursor.blinking }))
}

/** Reactive accessor for the temporary "new-designs" experiment. On unless the config turns it off. */
export function useNewDesigns() {
  const config = useConfig()
  return () => config.data.experimental?.["new-designs"] !== false
}

/** Reactive accessor for the temporary "session-find" experiment. */
export function useSessionFindExperiment() {
  const config = useConfig()
  return () => config.data.experimental?.["session-find"] === true
}

/** Reactive accessor for the temporary "compaction_fold" experiment. */
export function useCompactionFoldExperiment() {
  const config = useConfig()
  return () => config.data.experimental?.compaction_fold === true
}

/** Reactive accessor for the temporary "client-mcp" experiment. */
export function useClientMcpExperiment() {
  const config = useConfig()
  return () => config.data.experimental?.["client-mcp"] === true
}
