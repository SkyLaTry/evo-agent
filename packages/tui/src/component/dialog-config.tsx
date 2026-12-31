import { createMemo, createSignal } from "solid-js"
import { copyMode, useConfig, useNewDesigns } from "../config"
import { useRichMedia } from "../config/flag"
import { useTheme, useThemes } from "../context/theme"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useTuiApp } from "../context/runtime"
import { EVO_THEME } from "../theme"
import { useDialog, type DialogContext } from "../ui/dialog"
import { DialogSelect, DialogSelectChoice } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { DialogThemeList } from "./dialog-theme-list"
import { DialogIntegration } from "./dialog-integration"
import { DialogMcp } from "./dialog-mcp"
import { DialogVoice } from "./dialog-voice"
import { DialogPetColour } from "./dialog-pet-colour"
import { DialogCall } from "./dialog-call"
import { DialogJepa } from "./dialog-jepa"
import { DialogExperiments } from "./dialog-experiments"
import { DialogLanguage } from "./dialog-language"
import { useRoute } from "../context/route"
import { setAutostart } from "../util/autostart"
import { CATEGORY_TEXT, t } from "../i18n"

/** JEPA needs a session to attach to; on Home there is none, so say so instead of opening the submenu. */
function JepaSettingsDialog() {
  const route = useRoute()
  const dialog = useDialog()
  const toast = useToast()
  if (route.data.type !== "session") {
    toast.show({ message: "Open a session before configuring JEPA", variant: "warning" })
    dialog.clear()
    return null
  }
  return <DialogJepa sessionID={route.data.sessionID} />
}
type Setting = {
  title: string
  category: string
  path: string[]
  /** Shown below the list while the setting is selected, under the "new-designs" experiment. */
  description: string
  default: unknown
  /** The default under the `rich_media` flag, when it differs. */
  richMediaDefault?: unknown
  values?: readonly unknown[]
  labels?: readonly string[]
  step?: number
  min?: number
  max?: number
  format?: (value: unknown) => string
  keywords?: readonly string[]
  /** Under the "new-designs" experiment, enter opens this picker instead of cycling. ←/→ still cycle. */
  open?: (dialog: DialogContext) => void
  /** Side effect after the value is saved, e.g. installing a login unit. */
  apply?: (value: unknown) => void | Promise<void>
}

export const settings: Setting[] = [
  {
    title: "Theme",
    category: "Appearance",
    path: ["theme", "name"],
    description: "Color theme used across the interface",
    default: EVO_THEME,
    keywords: ["color scheme", "colors"],
    open: (dialog) =>
      dialog.replace(() => (
        <DialogThemeList onClose={() => dialog.replace(() => <DialogConfig current="theme.name" />)} />
      )),
  },
  {
    title: "Providers",
    category: "Integrations",
    path: ["_providers"],
    description: "Connect and manage model providers and accounts",
    default: "manage",
    values: ["manage"],
    keywords: ["provider", "login", "auth", "connect", "accounts", "models"],
    open: (dialog) => dialog.replace(() => <DialogIntegration />),
  },
  {
    title: "MCP servers",
    category: "Integrations",
    path: ["_mcp"],
    description: "Manage Model Context Protocol servers and tools",
    default: "manage",
    values: ["manage"],
    keywords: ["mcp", "servers", "tools", "context"],
    open: (dialog) => dialog.replace(() => <DialogMcp />),
  },
  {
    title: "Color mode",
    category: "Appearance",
    path: ["theme", "mode"],
    description: "Dark or light variant, or follow the system",
    default: "system",
    values: ["system", "dark", "light"],
    keywords: ["dark mode", "light mode", "system theme"],
  },
  {
    title: "Composer box",
    category: "Appearance",
    path: ["prompt", "box"],
    description: "Rounded corners or the normal square composer frame",
    default: "rounded",
    values: ["rounded", "normal"],
    keywords: ["input", "border", "box", "rounded", "prompt"],
  },
  {
    title: "Animations",
    category: "Appearance",
    path: ["animations"],
    description: "Whether spinners and transitions animate",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["motion", "effects"],
  },
  {
    title: "Sidebar",
    category: "Session",
    path: ["session", "sidebar"],
    description: "Whether the sidebar shows when there is room",
    default: "auto",
    values: ["hide", "auto"],
    keywords: ["side panel"],
  },
  {
    title: "Sidebar pet",
    category: "Session",
    path: ["pet", "enabled"],
    description: "Show the animated companion at the bottom of the sidebar when there is room",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["pet", "mascot", "companion", "cat"],
  },
  {
    title: "Pet colour",
    category: "Session",
    path: ["_pet_colour"],
    description: "Tint for the sidebar pet: a named preset or #rrggbb hex (same as /pet-colour)",
    default: "open",
    values: ["open"],
    keywords: ["pet", "colour", "color", "tint", "mascot"],
    open: (dialog) => dialog.replace(() => <DialogPetColour />),
  },
  {
    title: "Scrollbar",
    category: "Session",
    path: ["session", "scrollbar"],
    description: "Whether a scrollbar is shown next to the chat",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll bar"],
  },
  {
    title: "Scroll on send",
    category: "Session",
    path: ["session", "submit_scroll"],
    description: "Whether sending a prompt jumps to the latest message",
    default: "bottom",
    values: ["bottom", "keep"],
    labels: ["jump to latest", "keep position"],
    keywords: ["submit", "scroll position", "jump to latest", "follow"],
  },
  {
    title: "Thinking",
    category: "Session",
    path: ["session", "thinking"],
    description: "Whether model thinking is shown in the chat",
    default: "hide",
    values: ["hide", "show"],
    keywords: ["reasoning", "chain of thought"],
  },
  {
    title: "Markdown",
    category: "Session",
    path: ["session", "markdown"],
    description: "Whether chat markdown is rendered or shown as source",
    default: "rendered",
    values: ["source", "rendered"],
    keywords: ["syntax", "concealment", "rendering"],
  },
  {
    title: "Tool grouping",
    category: "Session",
    path: ["session", "grouping"],
    description: "Whether consecutive reads and searches are grouped",
    default: "auto",
    values: ["none", "auto"],
    keywords: ["transcript", "messages", "reads", "searches"],
  },
  {
    title: "Verbosity",
    category: "Session",
    path: ["session", "verbosity"],
    description: "How much tool activity is shown in the chat",
    default: "low",
    values: ["low", "medium", "high"],
    keywords: ["detail", "activity", "summary", "transcript"],
  },
  {
    title: "Transcript images",
    category: "Session",
    path: ["session", "image_preview"],
    description: "Whether images are shown in the chat",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "images", "tool output"],
  },
  {
    title: "TPS",
    category: "Session",
    path: ["session", "tps"],
    description: "Whether tokens per second are shown for responses",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["tokens per second", "throughput"],
  },
  {
    title: "New session location",
    category: "Session",
    path: ["session", "new_location"],
    description: "Directory new sessions start in",
    default: "launch",
    values: ["launch", "inherit"],
    labels: ["launch directory", "active session"],
    keywords: ["directory", "cwd", "inherit"],
  },
  {
    title: "Permissions",
    category: "Session",
    path: ["session", "permissions"],
    description: "Whether permission requests ask you or auto accept",
    default: "prompt",
    values: ["prompt", "autoaccept"],
    labels: ["prompt", "auto accept"],
    keywords: ["approve", "accept", "permission requests"],
  },
  {
    title: "Mode",
    category: "Tabs",
    path: ["tabs", "mode"],
    description: "Whether sessions open in tabs",
    default: "auto",
    values: ["off", "on", "auto"],
  },
  {
    title: "Scope",
    category: "Tabs",
    path: ["tabs", "scope"],
    description: "Whether tabs are per directory or shared everywhere",
    default: "cwd",
    values: ["cwd", "global"],
    labels: ["current directory", "global"],
  },
  {
    title: "Layout",
    category: "Tabs",
    path: ["tabs", "layout"],
    description: "Whether tabs run along the top or down the side",
    default: "horizontal",
    values: ["horizontal", "vertical"],
    keywords: ["sidebar", "orientation", "left"],
  },
  {
    title: "Indicators",
    category: "Tabs",
    path: ["tabs", "indicators"],
    description: "Whether tabs show status icons or always numbers",
    default: "status",
    values: ["status", "numbers"],
    labels: ["status icons", "always show numbers"],
    keywords: ["tab numbers", "number mode", "status icons"],
  },
  {
    title: "Layout",
    category: "Diffs",
    path: ["diffs", "view"],
    description: "Whether diffs are side by side or in one column",
    default: "auto",
    values: ["auto", "split", "unified"],
    keywords: ["diff layout", "split diff", "unified diff"],
  },
  {
    title: "Wrapping",
    category: "Diffs",
    path: ["diffs", "wrap"],
    description: "Whether long lines in diffs wrap",
    default: "word",
    values: ["none", "word"],
    keywords: ["diff wrap", "word wrap", "line wrap"],
  },
  {
    title: "File tree",
    category: "Diffs",
    path: ["diffs", "tree"],
    description: "Whether a file tree is shown next to diffs",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["diff files"],
  },
  {
    title: "Single patch",
    category: "Diffs",
    path: ["diffs", "single"],
    description: "Whether diffs show one file at a time",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["one file", "selected file"],
  },
  {
    title: "Scroll speed",
    category: "Input",
    path: ["scroll", "speed"],
    description: "How far each scroll step moves",
    default: 3,
    step: 0.25,
    min: 0.25,
    max: 10,
    format: (value) => Number(value).toFixed(2),
    keywords: ["scrolling"],
  },
  {
    title: "Acceleration",
    category: "Input",
    path: ["scroll", "acceleration"],
    description: "Whether scrolling speeds up the faster you scroll",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["scroll acceleration"],
  },
  {
    title: "Mouse",
    category: "Input",
    path: ["mouse"],
    description: "Whether the interface responds to the mouse",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["mouse capture"],
  },
  {
    title: "Editor context",
    category: "Input",
    path: ["prompt", "editor"],
    description: "Whether your editor's selection is added to prompts",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["file context", "prompt context", "editor selection"],
  },
  {
    title: "Large pastes",
    category: "Input",
    path: ["prompt", "paste"],
    description: "Whether large pastes are summarized or shown in full",
    default: "compact",
    values: ["compact", "full"],
    keywords: ["paste summary", "clipboard", "pasted content"],
  },
  {
    title: "Image previews",
    category: "Input",
    path: ["prompt", "image_preview"],
    description: "Whether attached images are previewed in the prompt",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["attachments", "clipboard", "images", "prompt"],
  },
  {
    title: "Shortcut hints",
    category: "Input",
    path: ["prompt", "hints"],
    description: "Whether agent and command shortcuts are shown under the prompt",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["footer hints", "keybind hints", "tab agents", "ctrl+p commands", "prompt"],
  },
  {
    title: "Leader timeout",
    category: "Input",
    path: ["leader", "timeout"],
    description: "How long the leader key waits for the next key",
    default: 2000,
    step: 250,
    min: 250,
    max: 10000,
    format: (value) => `${value} ms`,
    keywords: ["leader key", "shortcut timeout"],
  },
  {
    title: "Notifications",
    category: "Alerts",
    path: ["attention", "notifications"],
    description: "Whether to notify when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["system notifications", "desktop notifications", "alerts"],
  },
  {
    title: "Sounds",
    category: "Alerts",
    path: ["attention", "sound"],
    description: "Whether a sound plays when a session needs attention",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["audio", "sound effects", "alerts"],
  },
  {
    title: "Celebration sounds",
    category: "Alerts",
    path: ["attention", "celebration"],
    description: "Let the agent play a short celebration sound after a success",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["celebrate", "success", "agent tool", "sound"],
  },
  {
    title: "Volume",
    category: "Alerts",
    path: ["attention", "volume"],
    description: "Volume of alert sounds",
    default: 0.4,
    step: 0.1,
    min: 0,
    max: 1,
    format: (value) => `${Math.round(Number(value) * 100)}%`,
    keywords: ["sound volume", "audio volume"],
  },
  {
    title: "Voice output",
    category: "Voice",
    path: ["voice", "enabled"],
    description: "Speak assistant replies with text-to-speech",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["tts", "speak", "audio", "read aloud"],
  },
  {
    title: "Speak replies",
    category: "Voice",
    path: ["voice", "auto_speak"],
    description: "Speak each reply automatically when it finishes",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["tts", "automatic", "read aloud"],
  },
  {
    title: "Voice provider",
    category: "Voice",
    path: ["voice", "provider"],
    description: "Text-to-speech backend; Edge TTS is online and free",
    default: "edge",
    values: ["edge", "elevenlabs", "voicebox"],
    labels: ["Edge TTS", "ElevenLabs", "Voicebox (local)"],
    keywords: ["tts", "provider", "elevenlabs", "voicebox", "edge"],
  },
  {
    title: "Voice volume",
    category: "Voice",
    path: ["voice", "volume"],
    description: "Volume of spoken replies",
    default: 0.8,
    step: 0.1,
    min: 0,
    max: 1,
    format: (value) => `${Math.round(Number(value) * 100)}%`,
    keywords: ["tts", "volume", "audio"],
  },
  {
    title: "Voice & test",
    category: "Voice",
    path: ["_voice"],
    description: "Pick a provider voice and hear a sample",
    default: "open",
    values: ["open"],
    keywords: ["test voice", "preview", "speak", "voice profile", "tts"],
    open: (dialog) => dialog.replace(() => <DialogVoice />),
  },
  {
    title: "Voice call",
    category: "Voice",
    path: ["_call"],
    description: "Wake-word voice call: microphone, wake word, TTS and status check",
    default: "open",
    values: ["open"],
    keywords: ["call", "wake word", "microphone", "voice", "whisper", "hands-free"],
    open: (dialog) => dialog.replace(() => <DialogCall />),
  },
  {
    title: "Persist call",
    category: "Voice",
    path: ["call", "persist"],
    description: "Start a call automatically when the TUI opens; calls are otherwise off at every restart",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["call", "persist", "startup", "wake word"],
  },
  {
    title: "App language",
    category: "General",
    path: ["_language"],
    description: "Whole-app language: EN or GER. Switching restores the per-language TTS setup.",
    default: "open",
    values: ["open"],
    keywords: ["language", "english", "german", "deutsch", "locale", "sprache"],
    open: (dialog) => dialog.replace(() => <DialogLanguage />),
  },
  {
    title: "Experiments",
    category: "General",
    path: ["_experiments"],
    description: "Opt-in experimental features (same as /experiments)",
    default: "open",
    values: ["open"],
    keywords: ["experiments", "experimental"],
    open: (dialog) => dialog.replace(() => <DialogExperiments />),
  },
  {
    title: "JEPA world-model bridge",
    category: "Voice",
    path: ["_jepa"],
    description: "Local policy bridge over discovered sensors and actuators, attached to the current session",
    default: "open",
    values: ["open"],
    keywords: ["jepa", "world model", "sensors", "actuators", "gpio", "policy"],
    open: (dialog) => dialog.replace(() => <JepaSettingsDialog />),
  },
  {
    title: "Release highlights",
    category: "Alerts",
    path: ["highlights"],
    description: "Whether release highlights are shown after an update",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["what's new", "changelog", "release notes"],
  },
  {
    title: "Start at login",
    category: "Terminal",
    path: ["autostart"],
    description: "Start the EVO background service when you log in",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["autostart", "login", "boot", "service", "systemd"],
    apply: (value) => setAutostart(value === true),
  },
  {
    title: "Auto-refine harness",
    category: "Session",
    path: ["harness", "auto"],
    description: "Review and refine the continual harness after turns or compaction",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["refine", "harness", "automatic", "memory", "skills"],
  },
  {
    title: "Review interval",
    category: "Session",
    path: ["harness", "interval"],
    description: "Model steps between automatic harness reviews",
    default: 10,
    step: 1,
    min: 1,
    max: 100,
    keywords: ["refine", "interval", "steps", "harness"],
  },
  {
    title: "Auto-refine scope",
    category: "Session",
    path: ["harness", "scope"],
    description: "Whether automatic refinements write to this session or all sessions",
    default: "local",
    values: ["local", "global"],
    labels: ["this session", "all sessions"],
    keywords: ["refine", "scope", "global", "local", "harness"],
  },
  {
    title: "Window title",
    category: "Terminal",
    path: ["terminal", "title"],
    description: "Whether the window title shows the current session",
    default: true,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["terminal title", "tab title"],
  },
  {
    title: "Copy behavior",
    category: "Terminal",
    path: ["terminal", "copy"],
    description: "Whether selecting text copies it",
    default: copyMode({}),
    values: ["manual", "select", "primary", "both"],
    keywords: ["selection", "clipboard", "primary selection", "middle click"],
  },
  {
    title: "Developer tools",
    category: "Debug",
    path: ["debug", "devtools"],
    description: "Whether the developer tools bar is shown",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["debug bar", "developer tools"],
  },
  {
    title: "Turn token usage",
    category: "Debug",
    path: ["debug", "turn_tokens"],
    description: "Show per-turn token usage under each response",
    default: false,
    values: [false, true, "verbose"],
    labels: ["off", "on", "verbose"],
    keywords: ["tokens", "usage", "per turn", "context", "debug"],
  },
  {
    title: "Timing diagnostics",
    category: "Debug",
    path: ["debug", "timing"],
    description: "Show time-to-first-draw diagnostics",
    default: false,
    values: [false, true],
    labels: ["off", "on"],
    keywords: ["timing", "performance", "debug"],
  },
]

type GermanSettingText = {
  title?: string
  description?: string
  labels?: readonly string[]
  keywords?: readonly string[]
}

const GERMAN_LABELS: Record<string, string> = {
  off: "aus",
  on: "an",
  system: "System",
  dark: "dunkel",
  light: "hell",
  rounded: "abgerundet",
  normal: "normal",
  hide: "ausblenden",
  show: "anzeigen",
  "auto accept": "automatisch akzeptieren",
  prompt: "Abfrage",
  source: "Quellcode",
  rendered: "gerendert",
  none: "keine",
  auto: "automatisch",
  low: "niedrig",
  medium: "mittel",
  high: "hoch",
  "jump to latest": "zum neuesten springen",
  "keep position": "Position behalten",
  "launch directory": "Startverzeichnis",
  "active session": "aktive Sitzung",
  "current directory": "aktuelles Verzeichnis",
  global: "global",
  "status icons": "Status-Symbole",
  "always show numbers": "immer Nummern anzeigen",
  horizontal: "horizontal",
  vertical: "vertikal",
  split: "geteilt",
  unified: "vereint",
  word: "Wort",
  compact: "kompakt",
  full: "vollständig",
  manage: "verwalten",
  open: "öffnen",
  generate: "erzeugen",
  "this session": "diese Sitzung",
  "all sessions": "alle Sitzungen",
  local: "lokal",
  manual: "manuell",
  select: "ausgewählt",
  primary: "primär",
  both: "beide",
  verbose: "ausführlich",
  Edge: "Edge",
  edge: "Edge",
}

const GERMAN_SETTINGS: Record<string, GermanSettingText> = {
  "theme.name": { title: "Design", description: "Farben-Schema der gesamten Oberfläche" },
  _providers: { title: "Anbieter", description: "Modell-Anbieter und Konten verbinden und verwalten" },
  _mcp: { title: "MCP-Server", description: "Model Context Protocol Server und Tools verwalten" },
  "theme.mode": { title: "Farbmodus", description: "Dunkel, hell oder System übernehmen" },
  "prompt.box": { title: "Composer-Kasten", description: "Abgerundete Ecken oder der normale quadratische Composer-Rahmen" },
  animations: { title: "Animationen", description: "Ob Spinner und Übergänge animiert werden" },
  "session.sidebar": { title: "Seitenleiste", description: "Ob die Seitenleiste bei genügend Platz angezeigt wird" },
  "pet.enabled": { title: "Begleiter in der Seitenleiste", description: "Animierten Begleiter am unteren Rand der Seitenleiste anzeigen, wenn Platz ist" },
  _pet_colour: { title: "Begleiter-Farbe", description: "Färbung des Begleiters: ein benannter Vorgabe-Wert oder #rrggbb-Hex (wie /pet-colour)" },
  "session.scrollbar": { title: "Bildlaufleiste", description: "Ob neben dem Chat eine Bildlaufleiste angezeigt wird" },
  "session.submit_scroll": { title: "Beim Senden scrollen", description: "Ob das Senden eines Prompts zur neuesten Nachricht springt" },
  "session.thinking": { title: "Denkprozess", description: "Ob der Denkprozess des Modells im Chat angezeigt wird" },
  "session.markdown": { title: "Markdown", description: "Ob Chat-Markdown gerendert oder als Quelle angezeigt wird" },
  "session.grouping": { title: "Tool-Gruppierung", description: "Ob aufeinanderfolgende Lese- und Suchvorgänge gruppiert werden" },
  "session.verbosity": { title: "Ausführlichkeit", description: "Wie viel Tool-Aktivität im Chat angezeigt wird" },
  "session.image_preview": { title: "Transkript-Bilder", description: "Ob Bilder im Chat angezeigt werden" },
  "session.tps": { title: "TPS", description: "Ob Token pro Sekunde für Antworten angezeigt werden" },
  "session.new_location": { title: "Ort neuer Sitzungen", description: "Verzeichnis, in dem neue Sitzungen beginnen" },
  "session.permissions": { title: "Berechtigungen", description: "Ob Berechtigungsanfragen nachgefragt oder automatisch akzeptiert werden" },
  "tabs.mode": { title: "Modus", description: "Ob Sitzungen in Tabs geöffnet werden" },
  "tabs.scope": { title: "Bereich", description: "Ob Tabs pro Verzeichnis oder überall geteilt sind" },
  "tabs.layout": { title: "Layout", description: "Ob Tabs oben oder seitlich verlaufen" },
  "tabs.indicators": { title: "Indikatoren", description: "Ob Tabs Status-Symbole oder immer Nummern zeigen" },
  "diffs.view": { title: "Layout", description: "Ob Diffs nebeneinander oder in einer Spalte angezeigt werden" },
  "diffs.wrap": { title: "Zeilenumbruch", description: "Ob lange Diff-Zeilen umbrechen" },
  "diffs.tree": { title: "Dateibaum", description: "Ob neben Diffs ein Dateibaum angezeigt wird" },
  "diffs.single": { title: "Einzelner Patch", description: "Ob Diffs eine Datei nach der anderen zeigen" },
  "scroll.speed": { title: "Bildlaufgeschwindigkeit", description: "Wie weit jeder Bildlaufschritt bewegt" },
  "scroll.acceleration": { title: "Beschleunigung", description: "Ob das Bildlaufen beim schnelleren Scrollen beschleunigt" },
  mouse: { title: "Maus", description: "Ob die Oberfläche auf die Maus reagiert" },
  "prompt.editor": { title: "Editor-Kontext", description: "Ob die Editor-Auswahl an Prompts angehängt wird" },
  "prompt.paste": { title: "Große Einfügungen", description: "Ob große Einfügungen zusammengefasst oder vollständig angezeigt werden" },
  "prompt.image_preview": { title: "Bildvorschauen", description: "Ob angehängte Bilder im Prompt vorgemerkt werden" },
  "prompt.hints": { title: "Shortcut-Hinweise", description: "Ob Agent- und Befehlsshortcuts unter dem Prompt angezeigt werden" },
  "leader.timeout": { title: "Leader-Timeout", description: "Wie lange der Leader-Key auf die nächste Taste wartet" },
  "attention.notifications": { title: "Benachrichtigungen", description: "Ob bei Aufmerksamkeitserfordernis benachrichtigt wird" },
  "attention.sound": { title: "Töne", description: "Ob bei Aufmerksamkeitserfordernis ein Ton erklingt" },
  "attention.celebration": { title: "Feiertöne", description: "Kurzfeier nach Erfolg vom Agenten abspielen lassen" },
  "attention.volume": { title: "Lautstärke", description: "Lautstärke der Hinweis-Töne" },
  "voice.enabled": { title: "Sprachausgabe", description: "Antworten per Text-zu-Sprache aussprechen" },
  "voice.auto_speak": { title: "Antworten vorlesen", description: "Jede Antwort automatisch vorlesen, wenn sie fertig ist" },
  "voice.provider": { title: "Sprach-Anbieter", description: "Text-zu-Sprache-Backend; Edge TTS ist online und kostenlos" },
  "voice.volume": { title: "Stimm-Lautstärke", description: "Lautstärke der gesprochenen Antworten" },
  _voice: { title: "Stimme & Test", description: "Eine Anbieter-Stimme auswählen und eine Probe anhören" },
  _call: { title: "Sprach-Anruf", description: "Sprach-Anruf mit Weckwort: Mikrofon, Weckwort, TTS und Statusprüfung" },
  "call.persist": { title: "Anruf fortsetzen", description: "Beim Öffnen der TUI automatisch einen Anruf starten; Anrufe sind sonst bei jedem Neustart aus" },
  _language: { title: "Anwendungssprache", description: "Gesamte Anwendungssprache: EN oder GER. Das Umschalten stellt die jeweilige TTS-Einrichtung wieder her." },
  _experiments: { title: "Experimente", description: "Optionale experimentelle Funktionen, einschließlich LAN-Spiegel und Tailscale-Fernzugriff (wie /experiments)" },
  _jepa: { title: "JEPA-Weltmodell-Brücke", description: "Lokale Richtlinien-Brücke über erkannte Sensoren und Aktuatoren an der aktuellen Sitzung" },
  highlights: { title: "Versions-Highlights", description: "Ob Versionsneuheiten nach einem Update gezeigt werden" },
  autostart: { title: "Beim Anmelden starten", description: "Den EVO-Hintergrunddienst beim Anmelden starten" },
  "harness.auto": { title: "Harness automatisch verfeinern", description: "Den ständigen Harness nach Zügen oder Kompaktierung prüfen und verfeinern" },
  "harness.interval": { title: "Prüfintervall", description: "Modell-Schritte zwischen automatischen Harness-Prüfungen" },
  "harness.scope": { title: "Verfeinerungsbereich", description: "Ob automatische Verfeinerungen in dieser oder in allen Sitzungen geschrieben werden" },
  "mirror.enabled": { title: "LAN-Spiegel", description: "Ein Browser-Terminal von EVO an Geräte in diesem lokalen Netzwerk bereitstellen" },
  "mirror.remote": { title: "Fernzugriff über Tailscale", description: "Den Spiegel über Tailscale erreichen lassen. Tailscale installieren und auf jedem Gerät in dasselbe Tailnet einsteigen" },
  "mirror.persist": { title: "Spiegel weiterführen", description: "Den LAN-Spiegel als Anmeldedienst ausführen, auch wenn EVO geschlossen ist" },
  _mirror_regenerate: { title: "LAN-Link neu erzeugen", description: "Den Spiegel-Token durch einen neuen Link ersetzen. Der aktuelle Link bleibt bis zur Erneuerung gültig" },
  "mirror.port": { title: "Spiegel-Port", description: "Port, auf dem der lokale Netz-Spiegel lauscht" },
  "terminal.title": { title: "Fenstertitel", description: "Ob der Fenstertitel die aktuelle Sitzung zeigt" },
  "terminal.copy": { title: "Kopierverhalten", description: "Ob das Markieren von Text ihn kopiert" },
  "debug.devtools": { title: "Entwicklertools", description: "Ob die Entwickler-Toolbar angezeigt wird" },
  "debug.turn_tokens": { title: "Token-Verbrauch pro Zug", description: "Token-Verbrauch pro Zug unter jeder Antwort zeigen" },
  "debug.timing": { title: "Zeitdiagnose", description: "Zeitdiagnose bis zur ersten Zeichnung anzeigen" },
}

function localizedSetting(setting: Setting, language: string) {
  if (language !== "ger") return setting
  const translated = GERMAN_SETTINGS[setting.path.join(".")]
  const labels = translated?.labels ?? setting.labels?.map((label) => GERMAN_LABELS[label] ?? label)
  return {
    ...setting,
    title: translated?.title ?? setting.title,
    category: CATEGORY_TEXT.ger[setting.category] ?? setting.category,
    description: translated?.description ?? setting.description,
    labels,
    keywords: translated?.keywords ?? setting.keywords,
  }
}


export function settingID(setting: Setting) {
  return setting.path.join(".")
}

/** One-line overview strip for the settings surface. */
export function settingsSummary(input: {
  version: string
  theme: string
  providers: number
  mcp: number
  language?: string
}) {
  if (input.language === "ger") {
    return `EVO ${input.version} · Design ${input.theme} · ${input.providers} ${t(input.language, "summary.providers")} · ${input.mcp} MCP`
  }
  return `EVO ${input.version} · theme ${input.theme} · ${input.providers} providers · ${input.mcp} MCP`
}

export function DialogConfig(props: { current?: string }) {
  const config = useConfig()
  const data = useData()
  const location = useLocation()
  const app = useTuiApp()
  const newDesigns = useNewDesigns()
  const richMedia = useRichMedia()
  const dialog = useDialog()
  const toast = useToast()
  const themes = useThemes()
  const summary = () => {
    const target = location.current ?? data.location.default()
    return settingsSummary({
      version: app.version,
      theme: themes.selected,
      providers: data.location.provider.list(target)?.length ?? 0,
      mcp: data.location.mcp.server.list(target)?.length ?? 0,
      language: config.data.language,
    })
  }
  const current = Math.max(
    0,
    settings.findIndex((setting) => settingID(setting) === props.current),
  )
  const [selected, setSelected] = createSignal(current)
  const [saving, setSaving] = createSignal(false)
  const [query, setQuery] = createSignal("")
  // Three-tier progressive disclosure: common first, then the rest, then debug.
  const tierOf = (setting: Setting): 1 | 2 | 3 =>
    setting.category === "Debug"
      ? 3
      : [
          "theme.name",
          "theme.mode",
          "animations",
          "session.sidebar",
          "pet.enabled",
          "session.permissions",
          "voice.enabled",
          "attention.celebration",
        ].includes(setting.path.join("."))
        ? 1
        : 2
  const opening = settings[current]
  const [tier, setTier] = createSignal<1 | 2 | 3>(opening ? tierOf(opening) : 2)
  const visible = createMemo(() => {
    const all = settings.map((setting, index) => ({ setting, index }))
    if (query().trim()) return all
    return all.filter(({ setting }) => tierOf(setting) <= tier())
  })

  const value = (setting: Setting) => {
    const current = setting.path.reduce<unknown>((result, key) => {
      if (!result || typeof result !== "object") return undefined
      return (result as Record<string, unknown>)[key]
    }, config.data)
    // The theme context resolves aliases and missing themes, so it names what is actually shown.
    if (setting.path.join(".") === "theme.name") return themes.selected
    return current ?? (richMedia() && "richMediaDefault" in setting ? setting.richMediaDefault : setting.default)
  }
  const values = (setting: Setting) =>
    setting.path.join(".") === "theme.name"
      ? Object.keys(themes.all()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      : setting.values
  const display = (setting: Setting) => {
    const localized = localizedSetting(setting, config.data.language)
    const current = value(setting)
    if (setting.format) return setting.format(current)
    const index = setting.values?.indexOf(current)
    return index === undefined || index < 0 ? String(current) : (localized.labels?.[index] ?? String(current))
  }
  const options = createMemo(() => {
    const language = config.data.language
    const rows = visible().map(({ setting, index }) => {
      const localized = localizedSetting(setting, language)
      return {
      title: localized.title,
      category: localized.category,
      searchText: [setting.keywords?.join(" "), localized.keywords?.join(" "), localized.title, localized.category]
        .filter(Boolean)
        .join(" "),
      footer: newDesigns() ? (
        <DialogSelectChoice value={display(setting)} active={selected() === index} open={setting.open !== undefined} />
      ) : (
        display(setting)
      ),
      footerOverhang: newDesigns() ? 2 : undefined,
      detail: newDesigns()
        ? () => <SettingDetail setting={setting} display={display(setting)} tier={tierOf(setting)} />
        : undefined,
      value: index as number | "expand",
      }
    })
    if (!query().trim() && tier() < 3)
      rows.push({
        title: tier() === 1 ? t(language, "settings.more") : t(language, "settings.advanced"),
        category: "",
        searchText: "",
        footer: newDesigns() ? <DialogSelectChoice value="show" active={false} /> : "show",
        footerOverhang: newDesigns() ? 2 : undefined,
        detail: newDesigns() ? () => <text>{t(language, "settings.revealNext")}</text> : undefined,
        value: "expand" as const,
      })
    return rows
  })

  async function change(direction: number, index = selected()) {
    if (saving()) return
    const setting = settings[index]
    const current = value(setting)
    const choices = values(setting)
    const next = choices
      ? choices[(choices.indexOf(current) + direction + choices.length) % choices.length]
      : Math.min(setting.max!, Math.max(setting.min!, Number(current) + direction * setting.step!))
    if (next === current) return
    setSaving(true)
    await config
      .update((draft) => {
        const parent = setting.path.slice(0, -1).reduce<Record<string, unknown>>((result, key) => {
          if (!result[key] || typeof result[key] !== "object") result[key] = {}
          return result[key] as Record<string, unknown>
        }, draft)
        parent[setting.path.at(-1)!] = next
      })
      .then(() => setting.apply?.(next))
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title={t(config.data.language, "settings.title")}
      searchInTitle
      titlePlaceholder={t(config.data.language, "settings.search")}
      description={summary()}
      options={options()}
      // Under new designs the opening setting is focused without the current-item marker; changing a value keeps the
      // selection where it is.
      current={newDesigns() ? undefined : current}
      focusTarget={newDesigns() ? current : undefined}
      preserveSelection={newDesigns()}
      filterThreshold={0.7}
      onFilter={setQuery}
      onMove={(option) => {
        if (typeof option.value === "number") setSelected(option.value)
      }}
      onSelect={(option) => {
        if (option.value === "expand") {
          const next = (tier() + 1) as 1 | 2 | 3
          setTier(next)
          const first = settings.findIndex((setting) => tierOf(setting) === next)
          if (first >= 0) setSelected(first)
          return
        }
        const open = settings[option.value].open
        if (newDesigns() && open) return open(dialog)
        void change(1, option.value)
      }}
      footerHints={newDesigns() ? [] : [{ title: t(config.data.language, "settings.change"), label: "←/→" }]}
      bindings={[
        {
          bind: "left",
          title: t(config.data.language, "settings.previous"),
          group: t(config.data.language, "settings.title"),
          run: () => void change(-1),
        },
        {
          bind: "right",
          title: t(config.data.language, "settings.next"),
          group: t(config.data.language, "settings.title"),
          run: () => void change(1),
        },
      ]}
    />
  )
}

export function SettingDetail(props: { setting: Setting; display: string; tier: 1 | 2 | 3 }) {
  const theme = useTheme().surface("dialog")
  const config = useConfig()
  const language = () => config.data.language
  const localized = () => localizedSetting(props.setting, language())
  const defaultLabel = () => {
    if (props.setting.path.join(".") === "theme.name") return EVO_THEME
    const index = props.setting.values?.indexOf(props.setting.default)
    if (index !== undefined && index >= 0)
      return localized().labels?.[index] ?? String(props.setting.default)
    return props.setting.format ? props.setting.format(props.setting.default) : String(props.setting.default)
  }
  return (
    <box flexDirection="column">
      <text fg={theme.text.base} wrapMode="word">
        {localized().description}
      </text>
      <box flexDirection="row" gap={2} flexWrap="wrap">
        <text fg={theme.text.muted}>
          {t(language(), "settings.value")} <span style={{ fg: theme.text.base }}>{props.display}</span>
        </text>
        <text fg={theme.text.muted}>
          {t(language(), "settings.default")} <span style={{ fg: theme.text.base }}>{defaultLabel()}</span>
        </text>
        <text fg={theme.text.muted}>
          {localized().category} · {props.setting.path.join(".")}
        </text>
        <text fg={theme.text.muted}>
          {t(
            language(),
            props.tier === 1 ? "settings.tier.common" : props.tier === 2 ? "settings.tier.more" : "settings.tier.advanced",
          )}
        </text>
      </box>
    </box>
  )
}
