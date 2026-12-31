import {
  BoxRenderable,
  RGBA,
  TextareaRenderable,
  MouseEvent,
  MouseButton,
  PasteEvent,
  decodePasteBytes,
  measureEditText,
  stripAnsiSequences,
  type KeyEvent,
} from "@opentui/core"
import {
  createEffect,
  createMemo,
  onMount,
  createSignal,
  onCleanup,
  on,
  Show,
  Switch,
  Match,
  For,
} from "solid-js"
import path from "path"
import { useLocal } from "../../context/local"
import { useTheme, useThemes } from "../../context/theme"
import { tint } from "../../theme/color"
import { createAnimatable, tween } from "../../ui/animation"
import { EmptyBorder, SplitBorder } from "../../ui/border"
import { useTuiPaths, useTuiTerminalEnvironment } from "../../context/runtime"
import { useClipboard } from "../../context/clipboard"
import { Spinner } from "../spinner"
import { PromptContextMenu, type PromptContextMenuAction } from "../prompt-context-menu"
import { enqueueImprove, improveEntries, markImproveApplied, removeImprove } from "./improve-queue"
import { useClient } from "../../context/client"
import { useRoute } from "../../context/route"
import { usePromptRef } from "../../context/prompt"
import { useSessionTabs } from "../../context/session-tabs"
import { useEvent } from "../../context/event"
import { editorSelectionKey, useEditorContext, type EditorSelection } from "../../context/editor"
import { normalizePromptContent, openEditor } from "../../editor"
import { useExit } from "../../context/exit"
import { expandPromptInputPastedText, realignPromptInputMentions } from "../../prompt/mention"
import { parseSlashHead } from "../../prompt/parse"
import { parseRefine } from "../../prompt/refine"
import { resolvePetColor } from "../../feature-plugins/sidebar/pet-colours"
import { stallLevel } from "../../util/stream-stall"
import { createStore, produce, unwrap } from "solid-js/store"
import {
  emptyPrompt,
  keepPromptMedia,
  promptMediaDirectory,
  promptServer,
  usePromptHistory,
  type ChipData,
  type PromptFile,
  type PromptInfo,
  type PromptPartRef,
} from "../../prompt/history"
import {
  appendToSessionPrompt,
  forgetRestoredSessionPrompt,
  registerComposer,
  saveDraft,
  takeDraft,
} from "./draft-stash"
import { usePromptRestore } from "../../prompt/restore"
import { Skill } from "@opencode/schema/skill"
import { computePromptTraits } from "../../prompt/traits"
import { expandPastedTextPlaceholders, expandTrackedPastedText } from "../../prompt/part"
import { usePromptStash } from "../../prompt/stash"
import { DialogStash } from "../dialog-stash"
import { DialogPlanReview } from "../dialog-plan-review"
import { DialogJobs } from "../dialog-jobs"
import { DialogMediaGen } from "../dialog-media-gen"
import { formatCountdown, parseTimerDuration, timerStore } from "../../timer"
import { DialogPetColour } from "../dialog-pet-colour"
import { DialogHarnessHistory, DialogHarnessProposal } from "../dialog-harness"
import { Definition } from "@opencode/schema/harness"
import { rpcMessage } from "../../util/rpc"
import { type AutocompleteOption, type AutocompleteRef, Autocomplete } from "./autocomplete"
import { useRenderer } from "@opentui/solid"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { Locale } from "../../util/locale"
import { errorMessage } from "../../util/error"
import { createColors, createFrames } from "../../ui/spinner"
import { useDialog } from "../../ui/dialog"
import { DialogSelect } from "../../ui/dialog-select"
import { useAttention } from "../../context/attention"
import { registerCallDelivery, useCall } from "../../context/call"
import { registerDictateDelivery, useDictate } from "../../context/dictate"
import { DialogIntegration } from "../dialog-integration"
import { useConnected } from "../use-connected"
import { useToast } from "../../ui/toast"
import { createFadeIn } from "../../util/signal"
import { DialogSkill } from "../dialog-skill"
import { useConfig, useCursorStyle, useNewDesigns } from "../../config"
import { useRichMedia } from "../../config/flag"
import { usePromptMove } from "./move"
import {
  oversizedPastedVideo,
  isKeptAttachment,
  promptFilesForServer,
  readKeptAttachments,
  videoFilePath,
  resolvePastedAttachments,
} from "./local-attachment"
import { useMedia } from "../../context/media"
import { mediaKind, mediaMime, type MediaItem } from "../media/model"
import { keepMediaItems, MediaStrip } from "../media/strip"
import { locationKey, useData } from "../../context/data"
import { useLocation } from "../../context/location"
import { useArgs } from "../../context/args"
import { Keymap, type KeymapCommand } from "../../context/keymap"
import { useInteractivity } from "../../context/interactivity"
import { abbreviateHome } from "../../runtime"
import { Slot } from "../../plugin/render"
import type { SessionInbox } from "@opencode/schema/session-inbox"
import {
  deduplicatePromptImages,
  preserveMentionlessPromptAttachments,
  promptAttachmentLabel,
} from "../../prompt/attachment"
import { DialogImagePreview } from "../dialog-image-preview"
import { useDirectoryRecents } from "../../prompt/directory-recents"
import { directoryRecentValue } from "../../prompt/directory-completion"
import { useWorkingDirectoryActions } from "../../ui/working-directory-actions"
import { truncateFilePath } from "../../ui/file-path"
import { PromptMetadataRow } from "./metadata"
import { limitLabel, useUsageLimits } from "../usage"
import { t } from "../../i18n"

export type PromptProps = {
  sessionID?: string
  visible?: boolean
  disabled?: boolean
  muted?: boolean
  /** The session sidebar is on screen and already shows context and cost. */
  sidebarVisible?: boolean
  onSubmit?: () => void
  onEmptySubmit?: () => boolean | Promise<boolean>
  ref?: (ref: PromptRef | undefined) => void
  placeholders?: {
    normal?: string[]
    shell?: string[]
  }
}

export type PromptRef = {
  focused: boolean
  current: PromptInfo
  mode: "normal" | "shell"
  setMode(mode: "normal" | "shell"): void
  set(prompt: PromptInfo): void
  reset(): void
  blur(): void
  focus(): void
  submit(): void
}

const DRAFT_RETENTION_MIN_CHARS = 20
const revealedPromptMetadata = new WeakSet<object>()

function randomIndex(count: number) {
  if (count <= 0) return 0
  return Math.floor(Math.random() * count)
}

export function PromptInterruptStatus(props: {
  armed: boolean
  animations?: boolean
  text: RGBA
  subdued: RGBA
  warning: RGBA
  flash?: RGBA
}) {
  const ignition = createAnimatable(
    { level: 0 },
    { enabled: () => props.animations ?? false, transition: tween({ duration: 0.22 }) },
  )
  createEffect(
    on(
      () => props.armed,
      (armed) => {
        if (!armed || !props.animations) return ignition.jump({ level: 0 })
        ignition.jump({ level: 0.75 })
        ignition.animate({ level: 0 })
      },
      { defer: true },
    ),
  )
  const armedColor = createMemo(() => {
    const level = ignition.value().level
    if (level === 0 || !props.flash) return props.warning
    return tint(props.warning, props.flash, level)
  })

  return (
    <text fg={props.armed ? armedColor() : props.text} wrapMode="none" truncate flexShrink={1}>
      esc{" "}
      <span style={{ fg: props.armed ? armedColor() : props.subdued }}>
        {props.armed ? "again to interrupt" : "interrupt"}
      </span>
    </text>
  )
}

function hasEditorRangeSelection(selection: EditorSelection["ranges"][number]) {
  return (
    selection.selection.start.line !== selection.selection.end.line ||
    selection.selection.start.character !== selection.selection.end.character
  )
}

function getEditorRangeLabel(selection: EditorSelection["ranges"][number]) {
  if (!hasEditorRangeSelection(selection)) return
  if (selection.selection.start.line === selection.selection.end.line) return `#${selection.selection.start.line}`
  return `#${selection.selection.start.line}-${selection.selection.end.line}`
}

function formatEditorContext(selection: EditorSelection) {
  const selected = selection.ranges.filter(hasEditorRangeSelection)
  if (selected.length === 0)
    return `<system-update>Note: The user opened the file "${selection.filePath}". This may or may not be relevant to the current task.</system-update>\n`

  const ranges = selected.map((range, index) => {
    const prefix = selected.length > 1 ? `Selection ${index + 1}: ` : ""
    return `Note: The user selected ${prefix}${getEditorRangeLabel(range)} from "${selection.filePath}". \`\`\`${range.text}\`\`\`\n\n`
  })

  return `<system-update>${ranges.join("\n")} This may or may not be relevant to the current task.</system-update>\n`
}

function argumentSlash(input: string, commands: readonly KeymapCommand[]) {
  const head = parseSlashHead(input, /\s/)
  if (!head) return
  const command = commands.find(
    (command) =>
      command.slash?.arguments &&
      (command.slash.name === head.name || command.slash.aliases?.includes(head.name) === true),
  )
  if (!command) return
  return { command, input: head.arguments }
}

/**
 * The one-shot rewrite instruction for the composer's right-click "Improve":
 * enhance, correct and add clearly implied detail, replacing the user's draft with
 * the result and nothing else.
 */
function improveInstruction(text: string) {
  return [
    "You improve a message the user is about to send to an AI coding agent.",
    "Rewrite the message below: correct spelling, grammar and punctuation; make vague requests precise; add only important, clearly implied detail (scope, constraints, expected outcome) that helps the agent succeed.",
    "Keep the user's intent, tone, language and any explicit instructions they gave; never invent requirements the user did not imply.",
    "Reply with only the improved message — no preamble, quotes, explanations or markdown fences.",
    "",
    text,
  ].join("\n")
}

export function Prompt(props: PromptProps) {
  let input: TextareaRenderable
  let anchor: BoxRenderable
  const [inputTarget, setInputTarget] = createSignal<TextareaRenderable | undefined>()

  const enabled = useInteractivity()
  // While an "improve" refinement runs the composer is locked: the user can neither
  // type nor delete until the refined text replaces the input.
  const [improving, setImproving] = createSignal(false)
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number }>()
  const disabled = () => props.disabled || !enabled() || improving()
  const leader = Keymap.useLeaderActive()
  const muted = () => leader() || props.muted
  const local = useLocal()
  const paths = useTuiPaths()
  const terminalEnvironment = useTuiTerminalEnvironment()
  const clipboard = useClipboard()
  const client = useClient()
  const editor = useEditorContext()
  const route = useRoute()
  const promptRef = usePromptRef()
  const sessionTabs = useSessionTabs()
  const data = useData()
  const directoryRecents = useDirectoryRecents()
  const keymapCommands = Keymap.useCommands()
  const currentLocation = useLocation()
  const args = useArgs()
  const config = useConfig().data
  const lang = () => config.language
  const richMedia = useRichMedia()
  const media = useMedia()
  const cursorStyle = useCursorStyle()
  const dialog = useDialog()
  const attention = useAttention()
  const call = useCall()
  const dictate = useDictate()
  const [dictateHovered, setDictateHovered] = createSignal(false)
  const toast = useToast()
  // Timer instructions fire into the session that was active when the command
  // ran; if that session is gone, fall back to whichever session is active,
  // or ring when there is none and no instruction to run.
  createEffect(() => {
    const resolve = (preferred?: string) => {
      // The timer's own session first: it routes there as long as the client
      // still knows it — running or not. Eviction keeps session info, so a
      // session the user navigated away from still receives its timer; only a
      // truly gone (deleted) session falls through.
      if (preferred && data.session.get(preferred) !== undefined) return preferred
      // A timer with no session of its own (started from the home composer)
      // routes to the session being viewed when it fires.
      if (route.data.type === "session") {
        const viewed = route.data.sessionID
        if (data.session.get(viewed) !== undefined) return viewed
      }
      const active = data.session.active()
      return active[0]
    }
    timerStore.configure({
      fire: (timer) => {
        const sessionID = resolve(timer.sessionID)
        if (!sessionID || !timer.instruction) {
          toast.show({ message: t(lang(), "prompt.timerFinished"), variant: "info" })
          return
        }
        void client.api.session.prompt({ sessionID, text: timer.instruction, delivery: "steer" }).catch(toast.error)
      },
    })
  })
  const status = createMemo(() => data.session.status(props.sessionID ?? ""))
  // True while TTS reads this session's reply aloud: the footer shows the
  // speaker glyph so the source session is visible at a glance.
  const speaking = createMemo(
    () => (props.sessionID ? (sessionTabs.status(props.sessionID)?.speaking ?? false) : false),
  )
  const stash = usePromptStash()
  const keymap = Keymap.use()
  const renderer = useRenderer()
  const measure = (text: string) => measureEditText(text, { widthMethod: renderer.widthMethod })
  const exit = useExit()
  const dimensions = useTerminalDimensions()
  const theme = useTheme()
  const newDesigns = useNewDesigns()
  const { currentSyntax: syntax } = useThemes()
  const animationsEnabled = createMemo(() => config.animations ?? true)
  const list = createMemo(() => props.placeholders?.normal ?? [])
  const shell = createMemo(() => props.placeholders?.shell ?? [])
  const fileContextEnabled = createMemo(() => config.prompt?.editor ?? true)
  const [dismissedEditorSelectionKey, setDismissedEditorSelectionKey] = createSignal<string>()
  const editorContext = createMemo(() => {
    const selection = fileContextEnabled() ? editor.selection() : undefined
    if (!selection) return
    return editorSelectionKey(selection) === dismissedEditorSelectionKey() ? undefined : selection
  })
  const editorPath = createMemo(() => editorContext()?.filePath)
  const editorSelectionLabel = createMemo(() => {
    const ranges = editorContext()?.ranges
    if (!ranges) return
    const first = ranges.find(hasEditorRangeSelection) ?? ranges[0]
    if (!first) return
    return [getEditorRangeLabel(first), ranges.length > 1 ? `+${ranges.length - 1}` : undefined]
      .filter(Boolean)
      .join(" ")
  })
  const editorFileLabel = createMemo(() => {
    const value = editorPath()
    if (!value) return
    const filename = path.basename(value)
    const file = /^index\.[^./]+$/.test(filename)
      ? [path.basename(path.dirname(value)), filename].filter(Boolean).join("/")
      : filename
    return `${file.split(path.sep).join("/")}${editorSelectionLabel() ?? ""}`
  })
  const editorFileLabelDisplay = createMemo(() => {
    const file = editorFileLabel()
    if (!file) return
    return Locale.truncateMiddle(file, Math.max(12, Math.min(48, Math.floor(dimensions().width / 3))))
  })
  const editorContextLabelState = createMemo(() => editor.labelState())
  const [auto, setAuto] = createSignal<AutocompleteRef>()
  const move = usePromptMove({
    projectID: () =>
      (props.sessionID ? data.session.get(props.sessionID)?.projectID : undefined) ?? data.location.info()?.project.id,
    sessionID: () => props.sessionID,
  })
  const [pendingDirectory, setPendingDirectory] = createSignal<string>()
  const applyPetColour = (hex: string, name: string | undefined) =>
    useConfig()
      .update((draft) => {
        if (hex.length === 0) {
          if (draft.pet) delete draft.pet.colour
          return
        }
        if (!draft.pet) draft.pet = {}
        draft.pet.colour = hex
      })
      .then(() => toast.show({ message: name ?? `Pet colour ${hex}`, variant: "success" }))
      .catch(toast.error)
  Keymap.createLayer(() => ({
    mode: "global",
    enabled: !disabled(),
    commands: [
      {
        id: "session.cd",
        title: t(lang(), "prompt.changeDirectory"),
        slash: { name: "cd", arguments: true },
        run: async (input) => {
          if (!input?.trim()) {
            toast.show({ message: t(lang(), "prompt.directoryRequired"), variant: "error" })
            return
          }
          const sessionID = props.sessionID
          const session = sessionID ? data.session.get(sessionID) : undefined
          const sourceProjectID = session?.projectID ?? data.location.info()?.project.id
          const value = input.trim()
          const expanded =
            value === "~" ? paths.home : value.startsWith("~/") ? path.join(paths.home, value.slice(2)) : value
          const directory = path.resolve(
            session?.location.directory ?? currentLocation.current?.directory ?? data.location.default().directory,
            expanded,
          )
          if (!sessionID) {
            setPendingDirectory(directory)
            const location = await client.api.location.get({ location: { directory } }).catch((error) => {
              toast.show({ title: "Failed to change directory", message: errorMessage(error), variant: "error" })
              return undefined
            })
            if (!location) {
              setPendingDirectory(undefined)
              return
            }
            if (sourceProjectID) directoryRecents.touch(sourceProjectID, location.directory)
            currentLocation.set(location)
            setPendingDirectory(undefined)
            return
          }
          const error = await client.api.session.move({ sessionID, directory: input }).then(
            () => undefined,
            (error) => error,
          )
          if (error) {
            toast.show({ title: "Failed to change directory", message: errorMessage(error), variant: "error" })
            return
          }
          if (sourceProjectID) directoryRecents.touch(sourceProjectID, directory)
        },
      },
      {
        id: "session.rlm",
        title: "RLM mode or subagent depth",
        slash: { name: "rlm", arguments: true },
        run: async (input) => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionRlm"), variant: "warning" })
            return
          }
          // session.update replaces metadata wholesale: fetch the freshest
          // copy first so a stale client snapshot cannot drop keys written meanwhile.
          const fresh = await client.api.session.get({ sessionID }).catch(() => undefined)
          // Never merge into the stale client snapshot: a failed fetch means
          // the update could silently drop keys written meanwhile.
          if (!fresh) {
            toast.show({ message: t(lang(), "prompt.rlmLoadFailed"), variant: "error" })
            return
          }
          const metadata = { ...(fresh.metadata ?? {}) }
          const [head, ...rest] = (input ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)
          const save = async (success: string) => {
            const error = await client.api.session.update({ sessionID, metadata }).then(
              () => undefined,
              (error) => error,
            )
            if (error) {
              toast.show({ title: "Failed to update RLM", message: errorMessage(error), variant: "error" })
              return
            }
            toast.show({ variant: "success", message: success })
          }
          if (head === "depth") {
            const value = rest[0]
            const current = metadata["evo.rlm.depth"]
            if (value === undefined) {
              toast.show({
                variant: "info",
                message: typeof current === "number" ? `RLM subagent depth: ${current}` : "RLM subagent depth: default",
              })
              return
            }
            if (value === "default") {
              delete metadata["evo.rlm.depth"]
              await save("RLM subagent depth: default")
              return
            }
            const depth = Number(value)
            if (!Number.isInteger(depth) || depth < 0 || depth > 10) {
              toast.show({ message: t(lang(), "prompt.depthInvalid"), variant: "error" })
              return
            }
            metadata["evo.rlm.depth"] = depth
            await save(`RLM subagent depth: ${depth}`)
            return
          }
          const next = head === "on" ? true : head === "off" ? false : metadata["evo.rlm"] !== true
          metadata["evo.rlm"] = next
          await save(
            next ? "RLM ON: persistent Code Mode REPL for this session" : "RLM OFF: standard per-call Code Mode",
          )
        },
      },
      {
        id: "session.sources",
        title: t(lang(), "prompt.toggleSources"),
        slash: { name: "sources", aliases: ["source"], arguments: true },
        run: async (input) => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionSources"), variant: "warning" })
            return
          }
          // session.update replaces metadata wholesale: fetch the freshest
          // copy first so a stale client snapshot cannot drop keys written meanwhile.
          const fresh = await client.api.session.get({ sessionID }).catch(() => undefined)
          // Never merge into the stale client snapshot: a failed fetch means the
          // update could silently drop keys written meanwhile.
          if (!fresh) {
            toast.show({ message: t(lang(), "prompt.sourcesLoadFailed"), variant: "error" })
            return
          }
          const metadata = { ...(fresh.metadata ?? {}) }
          const head = (input ?? "").trim().toLowerCase()
          const next = head === "on" ? true : head === "off" ? false : metadata["evo.sources"] !== false
          metadata["evo.sources"] = next
          const error = await client.api.session.update({ sessionID, metadata }).then(
            () => undefined,
            (error) => error,
          )
          if (error) {
            toast.show({ title: "Failed to update sources", message: errorMessage(error), variant: "error" })
            return
          }
          toast.show({
            variant: "success",
            message: next ? "Sources shown for this session" : "Sources hidden for this session",
          })
        },
      },
      {
        id: "session.plan_review",
        title: t(lang(), "prompt.reviewPlan"),
        slash: { name: "plan-review", aliases: ["review-plan"] },
        run: () => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionPlanReview"), variant: "warning" })
            return
          }
          const plan = data.session.message
            .list(sessionID)
            .flatMap((message) => (message.type === "assistant" ? message.content : []))
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .at(-1)
            ?.trim()
          if (!plan) {
            toast.show({ message: t(lang(), "prompt.noPlanYet"), variant: "info" })
            return
          }
          dialog.replace(() => (
            <DialogPlanReview
              plan={plan}
              onApprove={() => {
                void client.api.session.switchAgent({ sessionID, agent: "build" }).catch(toast.error)
                input.setText(`Proceed with this plan:\n\n${plan}`)
                input.gotoBufferEnd()
              }}
              onRevise={() => {
                input.setText("Revise the plan: ")
                input.gotoBufferEnd()
                input.focus()
              }}
            />
          ))
        },
      },
      {
        id: "evo.timer",
        title: t(lang(), "prompt.timerTitle"),
        slash: { name: "timer", arguments: true },
        run: (input) => {
          const parsed = parseTimerDuration(input ?? "")
          if (!parsed) {
            toast.show({ message: "usage: /timer 5m|60s|1h instruction", variant: "warning" })
            return
          }
          const timer = timerStore.start(parsed.ms, parsed.rest || undefined, props.sessionID)
          toast.show({
            message: `${t(lang(), "prompt.timerRunning", { time: formatCountdown(timer.durationMs) })}${parsed.rest ? ` → ${parsed.rest}` : ""}`,
            variant: "info",
          })
        },
      },
      {
        id: "evo.pet.colour",
        title: t(lang(), "prompt.petColour"),
        slash: { name: "pet-colour", arguments: true, aliases: ["pet-color", "petcolour"] },
        run: (input) => {
          const match = resolvePetColor(input ?? "")
          if (match) {
            applyPetColour(match.hex, match.name)
            dialog.clear()
            return
          }
          dialog.replace(() => <DialogPetColour />)
        },
      },
      {
        id: "session.jobs",
        title: t(lang(), "prompt.backgroundJobs"),
        slash: { name: "jobs", aliases: ["workflows"] },
        run: () => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionJobs"), variant: "warning" })
            return
          }
          dialog.replace(() => <DialogJobs sessionID={sessionID} />)
        },
      },
      {
        id: "evo.celebrate",
        title: t(lang(), "prompt.celebrate"),
        palette: undefined,
        run: () => void attention.celebrate(),
      },
      {
        id: "evo.image-gen",
        title: t(lang(), "prompt.generateImage"),
        slash: { name: "image-gen" },
        run: () => dialog.replace(() => <DialogMediaGen kind="image" />),
      },
      {
        id: "evo.video-gen",
        title: t(lang(), "prompt.generateVideo"),
        slash: { name: "video-gen" },
        run: () => dialog.replace(() => <DialogMediaGen kind="video" />),
      },
      {
        id: "session.refine",
        title: t(lang(), "prompt.refineHarness"),
        slash: { name: "refine", arguments: true },
        run: (raw) => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionRefine"), variant: "warning" })
            return
          }
          const request = parseRefine(raw ?? "")
          if (!request) {
            toast.show({ message: t(lang(), "prompt.refineProjectUnsupported"), variant: "error" })
            return
          }
          toast.show({ variant: "info", message: t(lang(), "prompt.refining", { scope: request.scope }) })
          void client.api
            .rpc(Definition)
            .propose(
              { sessionID, scope: request.scope, instructions: request.instructions || undefined },
              { location: { directory: currentLocation.current?.directory ?? data.location.default().directory } },
            )
            .then((result) =>
              dialog.replace(() => (
                <DialogHarnessProposal sessionID={sessionID} proposal={result.proposal} baseline={result.baseline} />
              )),
            )
            .catch((error) => toast.show({ variant: "error", title: t(lang(), "prompt.refineFailed"), message: rpcMessage(error) }))
        },
      },
      {
        id: "session.harness",
        title: t(lang(), "prompt.harnessHistory"),
        slash: { name: "harness", aliases: ["refinements"] },
        run: () => {
          const sessionID = props.sessionID
          if (!sessionID) {
            toast.show({ message: t(lang(), "prompt.needSessionHarness"), variant: "warning" })
            return
          }
          dialog.replace(() => <DialogHarnessHistory sessionID={sessionID} />)
        },
      },
    ],
  }))
  const [cursorVersion, setCursorVersion] = createSignal(0)
  // A running turn that streams nothing for a while dims to the error tone.
  const [lastStream, setLastStream] = createSignal(Date.now())
  const [clock, setClock] = createSignal(Date.now())
  const touchStream = (event: { data: { sessionID: string } }) => {
    if (event.data.sessionID === props.sessionID) setLastStream(Date.now())
  }
  onCleanup(data.on("session.text.delta", touchStream))
  onCleanup(data.on("session.reasoning.delta", touchStream))
  onCleanup(data.on("session.tool.progress", touchStream))
  createEffect(() => {
    if (status() !== "running") return
    setLastStream(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1_000)
    timer.unref?.()
    onCleanup(() => clearInterval(timer))
  })
  const stalled = createMemo(
    () => stallLevel({ running: status() === "running", idleMs: clock() - lastStream() }) === "stalled",
  )
  const connected = useConnected()

  function promptModelWarning() {
    toast.show({
      variant: "warning",
      message: t(lang(), "prompt.connectToSend"),
      duration: 3000,
    })
    if (!connected()) {
      dialog.replace(() => <DialogIntegration />)
    }
  }

  function dismissEditorContext() {
    setDismissedEditorSelectionKey(editorSelectionKey(editorContext()))
    editor.clearSelection()
  }
  const fileStyleId = syntax().getStyleId("extmark.file")!
  const agentStyleId = syntax().getStyleId("extmark.agent")!
  const skillStyleId = syntax().getStyleId("extmark.skill")!
  const pasteStyleId = syntax().getStyleId("extmark.paste")!
  let promptPartTypeId = 0
  const event = useEvent()

  event.on("tui.prompt.append", (evt, { directory }) => {
    if (directory !== (currentLocation.current?.directory ?? data.location.default().directory)) return
    if (!input || input.isDestroyed) return
    input.insertText(evt.data.text)
    input.gotoBufferEnd()
  })

  createEffect(() => {
    if (!input || input.isDestroyed) return
    input.cursorColor = disabled() ? theme.background.raised.base : theme.text.base
  })

  const [store, setStore] = createStore<{
    prompt: PromptInfo
    mode: "normal" | "shell"
    extmarkToPart: Map<number, PromptPartRef>
    interrupt: number
    placeholder: number
  }>({
    placeholder: randomIndex(list().length),
    prompt: emptyPrompt(),
    mode: "normal",
    extmarkToPart: new Map(),
    interrupt: 0,
  })
  // A single escape arms the interrupt for five seconds. The arm belongs to the run it was
  // pressed in, so leaving that run clears it and the next run starts unarmed.
  createEffect(
    on(
      status,
      (value) => {
        if (value !== "running") setStore("interrupt", 0)
      },
      { defer: true },
    ),
  )

  const history = usePromptHistory(() => ({ ...unwrap(store.prompt), mode: store.mode }))
  let disposed = false
  let pasteQueue = Promise.resolve()

  function enqueuePaste(run: (changed: () => boolean) => Promise<void>) {
    pasteQueue = pasteQueue
      .then(async () => {
        if (disposed || input.isDestroyed || disabled()) return
        const before = { sessionID: props.sessionID, mode: store.mode, text: input.plainText }
        await run(
          () =>
            disposed ||
            input.isDestroyed ||
            disabled() ||
            props.sessionID !== before.sessionID ||
            store.mode !== before.mode ||
            input.plainText !== before.text,
        )
      })
      .catch((error) => {
        if (!disposed) toast.error(error)
      })
    return pasteQueue
  }

  // The composer's right-click menu: paste always, improve only with text to improve.
  const contextMenuActions = (): PromptContextMenuAction[] => [
    { title: t(lang(), "prompt.pasteClipboard"), run: () => keymap.dispatch("prompt.paste") },
    ...((input?.plainText ?? "").trim() !== "" ? [{ title: t(lang(), "prompt.improve"), run: improveInput }] : []),
  ]

  /**
   * The right-click "Improve": one stateless rewrite of the whole input on the
   * composer's current model. The composer locks (`improving` feeds `disabled`)
   * until the refined text replaces the input; on failure the input is untouched.
   * While the session runs, the refinement queues instead of competing with the
   * run: it executes at a step boundary or when the session goes idle.
   */
  const improveInput = async () => {
    if (improving()) return
    const text = input?.plainText ?? ""
    if (!text.trim()) return
    const sessionID = props.sessionID
    if (sessionID !== undefined && data.session.status(sessionID) === "running") {
      enqueueImprove(sessionID, text)
      toast.show({ message: t(lang(), "prompt.improveQueued"), variant: "info" })
      return
    }
    setImproving(true)
    try {
      const selection = local.model.selection()
      const result = await client.api.experimental.generate.text({
        prompt: improveInstruction(text),
        ...(selection
          ? { model: { providerID: selection.providerID, id: selection.modelID, variant: selection.variant } }
          : {}),
      })
      const improved = result.text?.trim()
      if (!improved) throw new Error("the model returned no text")
      applyImprovedText(improved)
    } catch (error) {
      toast.show({ title: "Could not improve the input", message: errorMessage(error), variant: "error" })
    } finally {
      setImproving(false)
    }
  }

  function applyImprovedText(text: string) {
    if (!input || input.isDestroyed) return
    input.setText(text)
    setStore("prompt", {
      ...realignPromptInputMentions(text, store.prompt, renderer.widthMethod),
      pasted: [],
    })
    restoreExtmarksFromPrompt(store.prompt)
    input.gotoBufferEnd()
  }

  // Improve queue triggers: pending entries run when the session goes idle, or
  // when the queue delivers at a step boundary while it runs — the moments
  // steering and queued prompts already reach the agent.
  let improveTrigger: { sessionID: string; running: boolean; pending: number } | undefined
  createEffect(() => {
    const sessionID = props.sessionID
    if (sessionID === undefined) return
    const running = data.session.status(sessionID) === "running"
    const pending = data.session
      .pending.list(sessionID)
      .filter((item) => item.type === "user" && item.delivery === "queue").length
    const before = improveTrigger
    improveTrigger = { sessionID, running, pending }
    if (before === undefined || before.sessionID !== sessionID) {
      // First observation of this session, or a switch into it: run the queue
      // when the session is already idle.
      if (!running) void runImproveQueue(sessionID)
      return
    }
    if (!improveEntries(sessionID).some((entry) => entry.status === "pending")) return
    if (before.running && !running) void runImproveQueue(sessionID)
    else if (running && pending < before.pending) void runImproveNext(sessionID)
  })

  async function runImproveNext(sessionID: string): Promise<void> {
    const entry = improveEntries(sessionID).find((item) => item.status === "pending")
    if (entry === undefined) return
    setImproving(true)
    try {
      // Improve what the composer holds now, not the enqueue-time snapshot: the
      // draft may have moved on since it was queued.
      const text = input?.plainText ?? entry.text
      const selection = local.model.selection()
      const result = await client.api.experimental.generate.text({
        prompt: improveInstruction(text),
        ...(selection
          ? { model: { providerID: selection.providerID, id: selection.modelID, variant: selection.variant } }
          : {}),
      })
      const improved = result.text?.trim()
      if (!improved) throw new Error("the model returned no text")
      applyImprovedText(improved)
      markImproveApplied(sessionID, entry.id, text)
    } catch (error) {
      toast.show({ title: "Could not improve the input", message: errorMessage(error), variant: "error" })
      removeImprove(sessionID, entry.id)
    } finally {
      setImproving(false)
    }
  }

  async function runImproveQueue(sessionID: string): Promise<void> {
    while (improveEntries(sessionID).some((item) => item.status === "pending")) await runImproveNext(sessionID)
  }

  const restorePrompt = usePromptRestore()
  // Interrupting before the model has answered with text or a tool call takes the prompt back, as /undo does: the
  // likeliest reason to stop that early is to reword what was just sent. A draft or a pending prompt means the user
  // has moved on to something else, so those keep the plain interrupt.
  async function interrupt(sessionID: string) {
    const takeBack = !store.prompt.text.trim() && data.session.pending.list(sessionID).length === 0
    const result = await client.api.session.interrupt({ sessionID, resume: true })
    // A repeated press finds the execution already stopping and reports nothing interrupted.
    if (!takeBack || !result.interrupted) return
    await client.api.experimental.session.wait({ sessionID })
    const messages = data.session.message.list(sessionID)
    const index = messages.findLastIndex((message) => message.type === "user")
    const message = messages[index]
    if (message?.type !== "user") return
    // A shell command, a compaction and a synthetic prompt each start a run of their own, so the one just stopped
    // wasn't this prompt's.
    const answered = messages.slice(index + 1).some((item) => {
      if (item.type === "shell" || item.type === "compaction" || item.type === "synthetic") return true
      return (
        item.type === "assistant" &&
        item.content.some((part) => part.type === "tool" || (part.type === "text" && part.text.trim()))
      )
    })
    if (answered) return
    const restored = await restorePrompt(message)
    // The model called no tool, so any file that changed meanwhile is the user's own edit.
    await client.api.session.revert.stage({ sessionID, messageID: message.id, files: false })
    // Nothing of an answer is lost and the prompt is back in the composer, so drop it for good instead of leaving a
    // "reverted" notice to redo from.
    await client.api.session.revert.commit({ sessionID })
    appendToSessionPrompt(sessionID, restored, renderer.widthMethod, { redoable: false })
  }

  const imageAttachments = createMemo(() =>
    (deduplicatePromptImages(store.prompt.files) ?? []).filter((file) => file.uri.startsWith("data:image/")),
  )
  const imagePreviewHeight = createMemo(() => Math.max(4, Math.min(8, Math.floor(dimensions().height / 4))))
  const imagePreviewWidth = createMemo(() => imagePreviewHeight() * 2)
  const visibleImageAttachments = createMemo(() => imageAttachments().slice(0, 3))

  function openImagePreview(initial: number) {
    const images = imageAttachments()
    if (images.length === 0) return
    dialog.replace(() => <DialogImagePreview images={images} initial={initial} />)
  }

  // Draft images and videos. Keeping the items that show the same file keeps their tiles as the prompt changes. A
  // `file://` uri names a file this terminal can read only when the server runs on this machine.
  const draftMedia = createMemo<readonly MediaItem[]>(
    (previous) =>
      keepMediaItems(
        previous,
        (deduplicatePromptImages(store.prompt.files) ?? []).flatMap((file, index) => {
          const mime = /^data:([^;,]+)/.exec(file.uri)?.[1] ?? mediaMime(file.path ?? file.uri) ?? ""
          const kind = mediaKind(mime, file.name)
          const local = file.uri.startsWith("file:") && terminalEnvironment.localServer === true
          if (kind === "other" || !(file.uri.startsWith("data:") || file.path || local)) return []
          const id = `draft:${file.mention?.text ?? index}`
          return [{ id, kind, mime, uri: file.uri, name: file.name, path: file.path }]
        }),
      ),
    [],
  )
  const [previewWidth, setPreviewWidth] = createSignal(dimensions().width - 6)

  createEffect(
    on(
      () => props.sessionID,
      () => {
        setStore("placeholder", randomIndex(list().length))
      },
      { defer: true },
    ),
  )

  const promptCommands = createMemo(() =>
    [
      {
        title: t(lang(), "prompt.clearPrompt"),
        name: "prompt.clear",
        category: "Prompt",
        palette: undefined,
        run: () => {
          clearPrompt()
          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.submitPrompt"),
        name: "prompt.submit",
        category: "Prompt",
        palette: undefined,
        run: async (_input: string | undefined, event?: KeyEvent) => {
          event?.preventDefault()
          event?.stopPropagation()
          if (!input.focused) return
          const handled = await submit()
          if (!handled) return

          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.queuePrompt"),
        name: "prompt.queue",
        category: "Prompt",
        run: async (_input: string | undefined, event?: KeyEvent) => {
          event?.preventDefault()
          event?.stopPropagation()
          if (!input.focused) return
          if (auto()?.visible && !auto()?.completeQueueableCommand()) return
          const handled = await submit("queue")
          if (!handled) return
          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.removeEditorContext"),
        name: "prompt.editor_context.clear",
        category: "Prompt",
        enabled: Boolean(editorContext()),
        run: () => {
          dismissEditorContext()
          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.paste"),
        name: "prompt.paste",
        category: "Prompt",
        palette: undefined,
        run: (_input: string | undefined, event?: KeyEvent) => {
          event?.preventDefault()
          event?.stopPropagation()
          return enqueuePaste(async (changed) => {
            const content = await clipboard.read()
            if (changed()) return
            if (content?.mime.startsWith("image/")) {
              pasteAttachment({
                filename: "clipboard",
                uri: `data:${content.mime};base64,${content.data}`,
              })
              return
            }
            if (content?.mime === "text/plain") {
              await pasteInputText(content.data, changed)
            }
          })
        },
      },
      {
        title: richMedia() ? "View media attachments" : "View image attachments",
        name: "prompt.images.view",
        category: "Prompt",
        enabled: richMedia() ? draftMedia().length > 0 : imageAttachments().length > 0,
        run: () => {
          if (!richMedia()) return openImagePreview(0)
          dialog.clear()
          media.openViewer(draftMedia(), 0)
        },
      },
      {
        title: t(lang(), "prompt.interrupt"),
        name: "session.interrupt",
        category: "Session",
        palette: undefined,
        enabled: status() === "running",
        run: () => {
          if (auto()?.visible) return
          if (!input.focused) return
          // TODO: this should be its own command
          if (store.mode === "shell") {
            setStore("mode", "normal")
            return
          }
          if (!props.sessionID) return

          setStore("interrupt", store.interrupt + 1)

          setTimeout(() => {
            setStore("interrupt", 0)
          }, 5000)

          if (store.interrupt >= 2) {
            void interrupt(props.sessionID).catch((error) =>
              toast.show({ message: errorMessage(error), variant: "error", duration: 5000 }),
            )
            setStore("interrupt", 0)
          }
          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.blockingTools"),
        name: "session.background",
        category: "Session",
        palette: undefined,
        enabled: status() === "running",
        run: () => {
          if (auto()?.visible) return
          if (!input.focused) return
          if (!props.sessionID) return

          void client.api.session.background({
            sessionID: props.sessionID,
          })
          dialog.clear()
        },
      },
      {
        title: t(lang(), "prompt.openEditor"),
        category: "Session",
        name: "prompt.editor",
        slash: { name: "editor" },
        run: async () => {
          dialog.clear()

          const editorPrompt = expandPromptInputPastedText(store.prompt, store.prompt.pasted, renderer.widthMethod)
          const value = editorPrompt.text
          const content = await openEditor({
            renderer,
            value,
            cwd:
              (data.location.info()?.project.directory === "/" ? undefined : data.location.info()?.project.directory) ||
              data.location.default().directory ||
              paths.cwd,
          }).catch((error) => {
            toast.show({ title: "Failed to open editor", message: errorMessage(error), variant: "error" })
          })
          if (!content) return
          const normalized = normalizePromptContent(content)

          input.setText(normalized)

          setStore("prompt", {
            ...realignPromptInputMentions(normalized, editorPrompt, renderer.widthMethod),
            pasted: [],
          })
          restoreExtmarksFromPrompt(store.prompt)
          input.cursorOffset = measure(normalized)
        },
      },
      {
        title: t(lang(), "prompt.skillsTitle"),
        name: "prompt.skills",
        category: "Prompt",
        slash: { name: "skills" },
        run: () => {
          dialog.replace(() => (
            <DialogSkill
              location={currentLocation.ref}
              onSelect={(skill) => {
                if (store.prompt.skills?.some((item) => item.id === skill)) return
                const text = `@${skill}`
                const start = input.cursorOffset
                const end = start + measure(text)
                input.insertText(text + " ")
                const part = { id: Skill.ID.make(skill), mention: { start, end, text } }
                const extmarkId = input.extmarks.create({
                  start,
                  end,
                  virtual: true,
                  styleId: skillStyleId,
                  typeId: promptPartTypeId,
                  data: { skill: part } satisfies ChipData,
                })
                setStore(
                  produce((draft) => {
                    draft.prompt.text = input.plainText
                    const skills = (draft.prompt.skills ??= [])
                    const index = skills.length
                    skills.push(part)
                    draft.extmarkToPart.set(extmarkId, { type: "skill", index })
                  }),
                )
              }}
            />
          ))
        },
      },
      {
        title: t(lang(), "prompt.manageWorkspaces"),
        desc: "Manage workspaces",
        name: "session.move",
        category: "Session",
        slash: { name: "worktrees" },
        run: () => {
          move.open()
        },
      },
    ].map(
      ({ name, category, ...command }) =>
        ({
          id: name,
          group: category,
          bind: false,
          palette: true as const,
          ...command,
        }) satisfies KeymapCommand,
    ),
  )

  Keymap.createLayer(() => ({
    mode: "global",
    enabled: !disabled(),
    commands: promptCommands(),
  }))

  // `prompt.images.view` shares its default key with `session.media.view`; the draft's attachments come first.
  Keymap.createLayer(() => ({
    priority: 1,
    enabled: !disabled(),
    bindings: ["prompt.queue", "prompt.images.view"],
  }))

  Keymap.createLayer(() => ({
    enabled: !disabled(),
    bindings: [
      "prompt.submit",
      "prompt.editor",
      "prompt.editor_context.clear",
      "prompt.stash",
      "prompt.stash.pop",
      "prompt.stash.list",
      "prompt.skills",
      "session.interrupt",
      "session.background",
      "session.move",
    ],
  }))

  const ref: PromptRef = {
    get focused() {
      return !disabled() && input.focused
    },
    get current() {
      return store.prompt
    },
    get mode() {
      return store.mode
    },
    focus() {
      if (disabled()) return
      input.focus()
    },
    blur() {
      input.blur()
    },
    setMode(mode) {
      setStore("mode", mode)
    },
    set(prompt) {
      history.reset()
      input.setText(prompt.text)
      setStore("prompt", prompt)
      restoreExtmarksFromPrompt(prompt)
      input.gotoBufferEnd()
    },
    reset() {
      resetComposer()
    },
    submit() {
      void submit()
    },
  }

  // Voice call delivery: transcribed speech lands here, then auto-sends
  // unless the user edits it within 3 seconds (see context/call.tsx).
  onCleanup(
    registerCallDelivery({
      deliver(text) {
        ref.set({ ...emptyPrompt(), text })
        ref.focus()
      },
      snapshot: () => ref.current.text,
      submit: () => ref.submit(),
    }),
  )

  // One-time dictation from the composer mic button: insert the transcript
  // at the cursor and leave it for editing (see context/dictate.tsx).
  onCleanup(
    registerDictateDelivery({
      insert(text) {
        if (disabled() || !input || input.isDestroyed) return false
        input.focus()
        input.insertText(text)
        return true
      },
    }),
  )

  function resetComposer() {
    forgetRestoredSessionPrompt(stashSessionID)
    history.reset()
    input.extmarks.clear()
    setStore("interrupt", 0)
    setStore("prompt", emptyPrompt())
    setStore("extmarkToPart", new Map())
    input.clear()
  }

  // Captured once: the session route is keyed by sessionID, so this Prompt
  // instance belongs to exactly one tab. Reading props.sessionID lazily would
  // observe the *next* route during onCleanup and stash under the wrong tab.
  const stashSessionID = props.sessionID

  onMount(() => {
    onCleanup(registerComposer(stashSessionID, ref))
    const saved = takeDraft(stashSessionID)
    if (store.prompt.text) return
    if (saved && saved.prompt.text) {
      input.setText(saved.prompt.text)
      setStore("prompt", saved.prompt)
      restoreExtmarksFromPrompt(saved.prompt)
      input.cursorOffset = Math.min(saved.cursor, measure(saved.prompt.text))
    }
  })

  onCleanup(() => {
    disposed = true
    if (store.prompt.text) {
      saveDraft(stashSessionID, { prompt: unwrap(store.prompt), cursor: input.cursorOffset })
    }
    setInputTarget(undefined)
    props.ref?.(undefined)
  })

  createEffect(() => {
    if (!input || input.isDestroyed) return
    if (props.visible === false || disabled() || dialog.stack.length > 0 || media.viewer() !== undefined) {
      if (input.focused) input.blur()
      input.focusable = false
      return
    }

    input.focusable = true
    // Slot/plugin updates can remount the background prompt while a dialog is open.
    // Keep focus with the dialog and let the prompt reclaim it after the dialog closes.
    if (!input.focused) input.focus()
  })

  createEffect(() => {
    if (!input || input.isDestroyed) return
    input.traits = {
      ...input.traits,
      ...computePromptTraits({
        mode: store.mode,
        autocompleteVisible: !!auto()?.visible,
      }),
    }
  })

  function restoreExtmarksFromPrompt(prompt: PromptInfo) {
    input.extmarks.clear()
    setStore("extmarkToPart", new Map())

    const parts = [
      ...(prompt.files ?? []).map((part, index) => ({
        mention: part.mention,
        ref: { type: "file" as const, index },
        styleId: fileStyleId,
        data: { file: unwrap(part) },
      })),
      ...(prompt.agents ?? []).map((part, index) => ({
        mention: part.mention,
        ref: { type: "agent" as const, index },
        styleId: agentStyleId,
        data: { agent: unwrap(part) },
      })),
      ...(prompt.skills ?? []).map((part, index) => ({
        mention: part.mention,
        ref: { type: "skill" as const, index },
        styleId: skillStyleId,
        data: { skill: unwrap(part) },
      })),
      ...prompt.pasted.map((part, index) => ({
        mention: part.source,
        ref: { type: "pasted" as const, index },
        styleId: pasteStyleId,
        data: { pasted: part.text, label: part.source.text },
      })),
    ]

    parts.forEach(({ mention, ref, styleId, data }) => {
      if (mention?.text) {
        const extmarkId = input.extmarks.create({
          start: mention.start,
          end: mention.end,
          virtual: true,
          styleId,
          typeId: promptPartTypeId,
          data,
        })
        setStore("extmarkToPart", (map: Map<number, PromptPartRef>) => {
          const newMap = new Map(map)
          newMap.set(extmarkId, ref)
          return newMap
        })
      }
    })
    localizeVideos(prompt)
    keepPromptMedia(prompt, paths.state)
    readKeptImages(prompt)
  }

  // A kept image goes back to its bytes, as pasted, so its preview and deduplication see it again. Its path names its
  // content, so the bytes go to the files of that path in whatever prompt the composer holds once they are read.
  function readKeptImages(prompt: PromptInfo) {
    const images = (prompt.files ?? []).filter(
      (file) => file.uri.startsWith("file:") && file.path && Bun.file(file.path).type.startsWith("image/"),
    )
    if (images.length === 0) return
    void readKeptAttachments(images, true, undefined).then((read) => {
      const bytes = new Map(read.files.map((file) => [file.path, file.uri]))
      setStore("prompt", "files", (files) =>
        files?.map((file) => {
          const uri = file.uri.startsWith("file:") ? bytes.get(file.path) : undefined
          return uri ? { ...file, uri } : file
        }),
      )
    })
  }

  // A local server's unmentioned `file://` video, such as one an undo restored, gets its path at once, so history and the
  // stash keep the file and sending reads it again and notices when it is gone. An `@` mention keeps the server's read,
  // as an `@` image does.
  function localizeVideos(prompt: PromptInfo) {
    if (terminalEnvironment.localServer !== true) return
    const local = (file: PromptFile) =>
      file.path || file.mention?.text.startsWith("@") ? undefined : videoFilePath(file.uri)
    if (!prompt.files?.some(local)) return
    // A new array, so the entry the prompt came from is left as it was.
    setStore("prompt", "files", (files) =>
      files?.map((file) => {
        const value = local(file)
        return value ? { ...file, path: value } : file
      }),
    )
  }

  // Undo restores a deleted chip's mark, with its data, after its part left the prompt.
  function rebindChip(prompt: PromptInfo, data: ChipData | undefined): PromptPartRef | undefined {
    const copy = <T extends { mention?: object }>(part: T) => ({
      ...part,
      mention: part.mention && { ...part.mention },
    })
    // A second chip for an attached file moves the first part's mention instead of adding one.
    if (data?.file && !prompt.files?.some((file) => file.uri === data.file?.uri))
      return { type: "file", index: (prompt.files ??= []).push(copy(data.file)) - 1 }
    if (data?.agent) return { type: "agent", index: (prompt.agents ??= []).push(copy(data.agent)) - 1 }
    if (data?.skill) return { type: "skill", index: (prompt.skills ??= []).push(copy(data.skill)) - 1 }
  }

  function syncExtmarksWithPromptParts() {
    const allExtmarks = input.extmarks.getAllForTypeId(promptPartTypeId)
    setStore(
      produce((draft) => {
        const newMap = new Map<number, PromptPartRef>()
        const fileExtmarks = new Map<number, NonNullable<PromptInfo["files"]>[number]>()
        const files: NonNullable<PromptInfo["files"]> = []
        const agents: NonNullable<PromptInfo["agents"]> = []
        const skills: NonNullable<PromptInfo["skills"]> = []
        const pasted: PromptInfo["pasted"] = []

        for (const extmark of allExtmarks) {
          // Undo restores the extmark after its entry in the live prompt has been removed.
          if (typeof extmark.data?.pasted === "string" && typeof extmark.data?.label === "string") {
            if (input.getTextRange(extmark.start, extmark.end) !== extmark.data.label) {
              input.extmarks.delete(extmark.id)
              continue
            }
            newMap.set(extmark.id, { type: "pasted", index: pasted.length })
            pasted.push({
              text: extmark.data.pasted,
              source: { start: extmark.start, end: extmark.end, text: extmark.data.label },
            })
            continue
          }
          const ref = draft.extmarkToPart.get(extmark.id) ?? rebindChip(draft.prompt, extmark.data)
          if (!ref) continue
          if (ref.type === "file") {
            const part = draft.prompt.files?.[ref.index]
            if (!part?.mention) continue
            part.mention.start = extmark.start
            part.mention.end = extmark.end
            files.push(part)
            fileExtmarks.set(extmark.id, part)
            continue
          }
          if (ref.type === "agent") {
            const part = draft.prompt.agents?.[ref.index]
            if (!part?.mention) continue
            part.mention.start = extmark.start
            part.mention.end = extmark.end
            const index = agents.length
            agents.push(part)
            newMap.set(extmark.id, { type: "agent", index })
            continue
          }
          if (ref.type === "skill") {
            const part = draft.prompt.skills?.[ref.index]
            if (!part?.mention) continue
            part.mention.start = extmark.start
            part.mention.end = extmark.end
            const index = skills.length
            skills.push(part)
            newMap.set(extmark.id, { type: "skill", index })
          }
        }

        const nextFiles = preserveMentionlessPromptAttachments(draft.prompt.files, files)
        const fileIndices = new Map(nextFiles.map((file, index) => [file, index]))
        for (const [extmark, file] of fileExtmarks) {
          const index = fileIndices.get(file)
          if (index !== undefined) newMap.set(extmark, { type: "file", index })
        }

        // Each content change syncs; replace a list only when its parts changed, so typing notifies no reader.
        const same = <T,>(next: T[], prev: T[] | undefined) =>
          next.length === (prev?.length ?? 0) && next.every((part, index) => part === prev?.[index])
        draft.extmarkToPart = newMap
        if (!same(nextFiles, draft.prompt.files)) draft.prompt.files = nextFiles
        if (!same(agents, draft.prompt.agents)) draft.prompt.agents = agents
        if (!same(skills, draft.prompt.skills)) draft.prompt.skills = skills
        if (!same(pasted, draft.prompt.pasted)) draft.prompt.pasted = pasted
      }),
    )
  }

  function restoreStash(prompt: PromptInfo) {
    ref.set(prompt)
    setStore("mode", prompt.mode ?? "normal")
  }

  const stashCommands = createMemo(() =>
    [
      {
        title: t(lang(), "prompt.stash"),
        name: "prompt.stash",
        category: "Prompt",
        enabled: !!store.prompt.text,
        run: () => {
          if (!store.prompt.text) return
          return enqueuePaste(async (changed) => {
            await stash.push({ prompt: { ...store.prompt, mode: store.mode } })
            if (changed()) return
            resetComposer()
            setStore("mode", "normal")
            dialog.clear()
          })
        },
      },
      {
        title: t(lang(), "prompt.stashPop"),
        name: "prompt.stash.pop",
        category: "Prompt",
        enabled: stash.list().length > 0,
        run: () =>
          enqueuePaste(async (changed) => {
            const entry = await stash.pop()
            if (entry && changed()) return stash.push(entry)
            if (entry) restoreStash(entry.prompt)
            dialog.clear()
          }),
      },
      {
        title: t(lang(), "prompt.stashList"),
        name: "prompt.stash.list",
        category: "Prompt",
        enabled: stash.list().length > 0,
        run: () => {
          dialog.replace(() => <DialogStash onSelect={(entry) => restoreStash(entry.prompt)} />)
        },
      },
    ].map(
      ({ name, category, ...command }) =>
        ({
          id: name,
          group: category,
          bind: false,
          palette: true as const,
          ...command,
        }) satisfies KeymapCommand,
    ),
  )

  Keymap.createLayer(() => ({
    mode: "global",
    enabled: !disabled(),
    commands: stashCommands(),
  }))

  Keymap.createLayer(() => {
    return {
      target: inputTarget,
      enabled: inputTarget() !== undefined && !disabled(),
      bindings: ["prompt.paste"],
    }
  })

  Keymap.createLayer(() => {
    return {
      target: inputTarget,
      enabled: inputTarget() !== undefined && !disabled() && store.prompt.text !== "",
      bindings: ["prompt.clear"],
    }
  })

  Keymap.createLayer(() => {
    return {
      target: inputTarget,
      enabled: (() => {
        cursorVersion()
        return (
          inputTarget() !== undefined &&
          !disabled() &&
          store.mode === "normal" &&
          !auto()?.visible &&
          input?.visualCursor.offset === 0
        )
      })(),
      commands: [
        {
          bind: "!",
          title: t(lang(), "prompt.shellMode"),
          group: "Prompt",
          // The layer's enabled state can lag behind a burst of typed keys, so check the live input at dispatch:
          // only a `!` typed into an empty prompt enters shell mode.
          enabled: () => input?.plainText === "" && input.visualCursor.offset === 0,
          run: () => {
            setStore("placeholder", randomIndex(shell().length))
            setStore("mode", "shell")
          },
        },
      ],
    }
  })

  Keymap.createLayer(() => {
    return {
      priority: 1,
      target: inputTarget,
      enabled: inputTarget() !== undefined && !disabled() && store.mode === "shell",
      commands: [
        { bind: "escape", title: t(lang(), "prompt.exitShellMode"), group: "Prompt", run: () => setStore("mode", "normal") },
        {
          bind: "ctrl+c",
          title: t(lang(), "prompt.exitShellMode"),
          group: "Prompt",
          enabled: () => store.prompt.text === "",
          run: () => setStore("mode", "normal"),
        },
      ],
    }
  })

  Keymap.createLayer(() => {
    return {
      target: inputTarget,
      enabled: (() => {
        cursorVersion()
        return inputTarget() !== undefined && !disabled() && store.mode === "shell" && input?.visualCursor.offset === 0
      })(),
      commands: [
        { bind: "backspace", title: t(lang(), "prompt.exitShellMode"), group: "Prompt", run: () => setStore("mode", "normal") },
      ],
    }
  })

  Keymap.createLayer(() => {
    return {
      priority: 1,
      target: inputTarget,
      enabled: (() => {
        cursorVersion()
        return inputTarget() !== undefined && !disabled() && !auto()?.visible && input !== undefined
      })(),
      commands: [
        {
          id: "prompt.history.previous",
          title: t(lang(), "prompt.prevHistory"),
          group: "Prompt",
          run() {
            if (input.cursorOffset !== 0) {
              if (input.scrollY + input.visualCursor.visualRow === 0) {
                input.cursorOffset = 0
                return
              }
              input.moveCursorUp()
              return
            }

            const item = history.move(-1, input.plainText)
            if (!item) return false
            input.setText(item.text)
            setStore("prompt", item)
            setStore("mode", item.mode ?? "normal")
            restoreExtmarksFromPrompt(item)
            input.cursorOffset = 0
          },
        },
      ],
    }
  })

  Keymap.createLayer(() => {
    return {
      priority: 1,
      target: inputTarget,
      enabled: (() => {
        cursorVersion()
        return inputTarget() !== undefined && !disabled() && !auto()?.visible && input !== undefined
      })(),
      commands: [
        {
          id: "prompt.history.next",
          title: t(lang(), "prompt.nextHistory"),
          group: "Prompt",
          run() {
            const end = measure(input.plainText)
            if (input.cursorOffset !== end) {
              if (
                input.scrollY + input.visualCursor.visualRow ===
                Math.max(0, input.editorView.getTotalVirtualLineCount() - 1)
              ) {
                input.cursorOffset = end
                return
              }
              input.moveCursorDown()
              return
            }

            const item = history.move(1, input.plainText)
            if (!item) return false
            input.setText(item.text)
            setStore("prompt", item)
            setStore("mode", item.mode ?? "normal")
            restoreExtmarksFromPrompt(item)
            input.cursorOffset = measure(item.text)
          },
        },
      ],
    }
  })

  // Down also toggles the subagent picker; keep it moving through a multi-line prompt when history doesn't claim it.
  Keymap.createLayer(() => ({
    priority: 1,
    target: inputTarget,
    enabled: () =>
      inputTarget() !== undefined &&
      !disabled() &&
      !auto()?.visible &&
      input !== undefined &&
      input.scrollY + input.visualCursor.visualRow < input.editorView.getTotalVirtualLineCount() - 1,
    bindings: ["input.move.down"],
  }))

  // Prevent overlapping invocations (e.g. a double-pressed Enter, or the
  // input's native onSubmit racing another dispatch). Without this guard,
  // a second call slips past the empty-input check before the first call
  // clears `store.prompt.text`, then awaits its own `session.create` and
  // ultimately reads the now-empty store — sending a phantom empty prompt
  // to a freshly created session.
  let submitting = false
  async function submit(delivery: SessionInbox.Delivery = "steer") {
    if (disabled()) return false
    if (submitting) return false
    submitting = true
    try {
      return await submitInner(delivery)
    } finally {
      submitting = false
    }
  }

  async function submitInner(delivery: SessionInbox.Delivery) {
    // IME: double-defer may fire before onContentChange flushes the last
    // composed character (e.g. Korean hangul) to the store, so read
    // plainText directly and sync before any downstream reads.
    if (input && !input.isDestroyed && input.plainText !== store.prompt.text) {
      setStore("prompt", "text", input.plainText)
      syncExtmarksWithPromptParts()
    }
    // A queued submit can land after unmount; the extmarks read below throws
    // on a destroyed editor, and there is nothing left to submit into.
    if (!input || input.isDestroyed) return false
    if (move.creating()) return false
    if (auto()?.visible) return false
    const trimmed = store.prompt.text.trim()
    if (!trimmed && (!props.sessionID || store.mode === "shell" || delivery === "queue"))
      return delivery === "steer" ? (await props.onEmptySubmit?.()) === true : false
    const exitWord = trimmed === "exit" || trimmed === "quit" || trimmed === ":q"
    const inputText = expandTrackedPastedText(
      store.prompt.text,
      input.extmarks.getAllForTypeId(promptPartTypeId).flatMap((extmark) => {
        const ref = store.extmarkToPart.get(extmark.id)
        if (ref?.type !== "pasted") return []
        const part = store.prompt.pasted[ref.index]
        if (!part) return []
        return [{ start: extmark.start, end: extmark.end, text: part.text }]
      }),
      renderer.widthMethod,
    )
    const slash = argumentSlash(inputText, keymapCommands())
    if (delivery === "queue" && (store.mode === "shell" || exitWord || slash)) {
      toast.show({ message: t(lang(), "prompt.cannotQueue"), variant: "warning" })
      return false
    }
    if (exitWord) {
      void exit()
      return true
    }
    if (slash) {
      clearPrompt()
      await slash.command.run(slash.input)
      return true
    }
    const slashHead = parseSlashHead(inputText, /\s/)
    const isCommand =
      slashHead !== undefined &&
      (data.location.command.list(currentLocation.ref) ?? []).some((command) => command.name === slashHead.name)
    const editorSelection = editorContext()
    const pendingEditorSelection = editorSelection && editor.labelState() === "pending" ? editorSelection : undefined
    if (delivery === "queue" && pendingEditorSelection) {
      toast.show({ message: t(lang(), "prompt.editorCannotQueue"), variant: "warning" })
      return false
    }
    // `/goal <objective>` while the session is already working (or has queued
    // prompts): ask whether the kickoff steers now or parks in the queue. The
    // goal plugin honors the delivery either way; on an idle session with an
    // empty queue the head delivers immediately, so no choice is needed.
    let goalDelivery = delivery
    if (delivery === "steer" && slashHead?.name === "goal" && props.sessionID !== undefined) {
      const objective = slashHead.arguments.trim()
      const control = objective.toLowerCase()
      const busy =
        data.session.status(props.sessionID) === "running" ||
        data.session.pending.list(props.sessionID).some((item) => item.delivery === "queue")
      if (
        objective &&
        control !== "pause" &&
        control !== "resume" &&
        control !== "queue" &&
        control !== "clear" &&
        busy
      ) {
        const choice = await new Promise<"steer" | "queue" | undefined>((resolve) => {
          dialog.replace(() => (
            <DialogSelect
              title="Goal"
              description="The session is working — run the goal now, or queue it behind the pending messages?"
              options={[
                { title: t(lang(), "prompt.runGoalNow"), value: "steer" as const },
                { title: t(lang(), "prompt.queueGoal"), value: "queue" as const },
              ]}
              onSelect={(option) => {
                dialog.clear()
                resolve(option.value)
              }}
              onCancel={() => {
                dialog.clear()
                resolve(undefined)
              }}
            />
          ))
        })
        if (choice === undefined) return false
        goalDelivery = choice
      }
    }
    const agent = local.agent.current()
    if (!agent) return false
    const selection = local.model.selection()
    if (!selection) {
      void promptModelWarning()
      return false
    }
    const usesModel = !props.sessionID || store.mode !== "shell"
    // A provider that uses an identity has no models while signed out; the server's answer asks for the sign-in.
    const identity = (data.location.provider.list(currentLocation.ref) ?? []).find(
      (provider) => provider.id === selection.providerID,
    )?.experimental?.identity
    if (usesModel && !identity && !local.model.available(selection)) {
      toast.show({
        title: t(lang(), "prompt.modelUnavailable"),
        message: t(lang(), "prompt.modelUnavailableMsg", { id: `${selection.providerID}/${selection.modelID}` }),
        variant: "warning",
      })
      return false
    }

    // Snapshot the composer and clear it synchronously, before the first await.
    // Everything below reads the snapshot: text typed while a request is in
    // flight lands in the already-empty composer and survives, and prompt
    // history records exactly what was submitted instead of the live store
    // (which may have absorbed mid-flight typing). Failure paths restore the
    // snapshot unless the user has started typing something new.
    const currentMode = store.mode
    const entry = { ...store.prompt, mode: currentMode }
    if (trimmed) {
      resetComposer()
      props.onSubmit?.()
    }
    const restoreEntry = () => {
      if (disposed || input.isDestroyed || input.plainText !== "") return
      input.setText(entry.text)
      setStore("prompt", entry)
      setStore("mode", entry.mode ?? "normal")
      restoreExtmarksFromPrompt(entry)
      input.cursorOffset = measure(entry.text)
    }
    const fail = (title: string, error: unknown) => {
      toast.show({ title, message: errorMessage(error), variant: "error" })
      restoreEntry()
    }
    const attempt = async (title: string, run: () => Promise<unknown>) => {
      return run().then(
        () => true,
        (error: unknown) => {
          fail(title, error)
          return false
        },
      )
    }

    const variant = selection.variant
    let sessionID = props.sessionID
    let session = sessionID ? data.session.get(sessionID) : undefined
    let finishMoveProgress = false
    // New-session sends wait for creation and environment setup.
    let newSession: { gate: Promise<unknown>; recover: (error: unknown) => void } | undefined
    if (sessionID == null) {
      const directory = await move.getDirectory()
      if (move.pending() && !directory) {
        restoreEntry()
        return false
      }
      finishMoveProgress = Boolean(move.progress())
      // The location context is where the next session is created: seeded by the home
      // route (launch cwd, inherited session location, or picked project) and updated
      // by /cd before a session exists.
      const location = currentLocation.ref ?? data.location.default()

      // Optimistic create: the data layer mints the ID client-side and admits
      // a local session record synchronously, so the navigation below happens
      // immediately — enter feels sent even while the create round-trip is in
      // flight. Sends against the new session gate on the request.
      const newSessionID = args.takeNewSessionID()
      const created = data.session.create({
        id: newSessionID,
        location: directory ? { directory } : location,
        agent: agent.id,
        model: {
          providerID: selection.providerID,
          id: selection.modelID,
          variant,
        },
      })
      if (newSessionID !== undefined) created.request.catch(() => args.restoreNewSessionID(newSessionID))
      sessionID = created.id
      session = data.session.get(created.id)
      newSession = {
        gate: created.request.then(async (info) => {
          if (terminalEnvironment.variables !== undefined) {
            await client.api.session.environment({ sessionID: created.id, variables: terminalEnvironment.variables })
          }
        }),
        recover: (error) => {
          toast.show({
            title: data.session.get(created.id) ? "Failed to set up session" : "Creating a session failed",
            message: errorMessage(error),
            variant: "error",
          })
          const active =
            route.data.type === "session" && route.data.sessionID === created.id ? promptRef.current : undefined
          const current = active?.current
          const draft = current?.text
            ? { prompt: { ...unwrap(current) }, cursor: Infinity }
            : (takeDraft(created.id) ?? { prompt: entry, cursor: Infinity })
          saveDraft(undefined, draft)
          active?.reset()
          if (sessionTabs.enabled()) {
            sessionTabs.close(created.id)
          } else if (route.data.type === "session" && route.data.sessionID === created.id) {
            route.navigate({ type: "home" })
          }
        },
      }
    }

    const target = sessionID
    const prepareAgent = async () => {
      if (!session) {
        await data.session.sync(target)
        session = data.session.get(target)
      }
      if (session?.agent !== agent.id) {
        await client.api.session.switchAgent({ sessionID: target, agent: agent.id })
      }
    }
    const commitModel = () => {
      const model = { providerID: selection.providerID, id: selection.modelID, variant }
      const cancelCommit = local.model.trackSessionCommit(target, model, agent.id)
      return client.api.session.switchModel({ sessionID: target, model }).catch((error) => {
        cancelCommit()
        throw new Error(`Failed to switch model: ${errorMessage(error)}`, { cause: error })
      })
    }
    const commitSelection = async () => {
      await prepareAgent()
      await commitModel()
    }
    if (!trimmed) {
      // Blank Enter in an existing session commits the composer's agent and
      // model selection, then hands off to the route (queued prompt promotion).
      await attempt("Failed to prepare session", async () => {
        await commitSelection()
        await props.onEmptySubmit?.()
      })
      return true
    }
    history.append(entry)
    // Files history or the stash kept as local paths are sent as the bytes read now, never as this machine's paths.
    const localServer = terminalEnvironment.localServer === true
    const server = richMedia() ? promptServer(client.url) : undefined
    const kept = entry.files?.some((file) => isKeptAttachment(file, localServer, server))
      ? await readKeptAttachments(entry.files, localServer, server)
      : undefined
    if (kept?.unreadable.length)
      toast.show({
        message: kept.unreadable.length === 1
          ? t(lang(), "prompt.unreadableOne", { list: kept.unreadable.join(", ") })
          : t(lang(), "prompt.unreadableMany", { list: kept.unreadable.join(", ") }),
        variant: "warning",
      })
    if (currentMode === "shell") {
      move.startSubmit()
      const send = () => client.api.session.shell({ sessionID: target, command: inputText })
      void (newSession ? newSession.gate.then(send) : send()).catch((error) =>
        newSession ? newSession.recover(error) : fail("Failed to run shell command", error),
      )
      setStore("mode", "normal")
    } else if (slashHead && isCommand) {
      const send = async () => {
        // Commands inherit the composer selection; command-specific overrides
        // remain server-owned and run after this preparation.
        await commitSelection()
        return client.api.session.command({
          sessionID: target,
          name: slashHead.name,
          text: slashHead.arguments,
          files: promptFilesForServer(kept?.files ?? entry.files, localServer, promptMediaDirectory(paths.state)),
          agents: entry.agents,
          skills: entry.skills?.length ? entry.skills : undefined,
          delivery: goalDelivery,
        })
      }
      void (newSession ? newSession.gate.then(send) : send()).catch((error) =>
        newSession ? newSession.recover(error) : fail("Failed to run command", error),
      )
    } else {
      move.startSubmit()
      if (!(await attempt("Failed to prepare session", prepareAgent))) return true
      // Revert must settle before optimistic admission: its committed echo
      // splices every local row at or after the boundary, which would include
      // a freshly admitted prompt.
      if (
        session?.revert &&
        !(await attempt("Failed to commit revert", () => client.api.session.revert.commit({ sessionID: target })))
      )
        return false
      if (pendingEditorSelection) {
        // Keep editor context hidden while admitting it before the corresponding user prompt.
        const send = () =>
          client.api.session.synthetic({
            sessionID: target,
            text: formatEditorContext(pendingEditorSelection),
            resume: false,
          })
        // Fold into the setup gate so the context still admits before the
        // user prompt once the session exists.
        if (newSession) newSession.gate = newSession.gate.then(send)
        else if (!(await attempt("Failed to send editor context", send))) return false
      }
      // The data layer admits optimistically: the prompt renders immediately
      // and rolls back if the server rejects it, so submission does not wait
      // on the network. On rejection the row is already rolled back; restore
      // the composer unless the user has started typing something new.
      data.session
        .prompt({
          sessionID: target,
          text: inputText,
          files: promptFilesForServer(kept?.files ?? entry.files, localServer, promptMediaDirectory(paths.state)),
          agents: entry.agents,
          skills: entry.skills?.length ? entry.skills : undefined,
          delivery,
          gate: newSession?.gate,
          // Commit the captured selection after earlier admissions, including
          // compaction setup. Cached state may still precede their SSE echoes;
          // the server makes an unchanged selection a no-op.
          prepare: commitModel,
        })
        .catch((error) => (newSession ? newSession.recover(error) : fail("Failed to send prompt", error)))
      if (pendingEditorSelection) editor.markSelectionSent()
    }

    // Optimistic admission puts the message in the store synchronously, so
    // the session view renders it on arrival.
    if (!props.sessionID) {
      if (pendingEditorSelection) editor.preserveSelectionFromNewSession()
      // Text typed while session creation was in flight lives in this (home)
      // prompt, which unmounts on navigation and would stash it under the
      // home key. Re-stash it under the new session so that composer restores
      // it, and clear it here so onCleanup does not also stash it for home.
      if (!disposed && !input.isDestroyed && store.prompt.text) {
        // Copy before clearing: unwrap returns the live store target, and the
        // resetComposer store write merges into that same object.
        saveDraft(sessionID, { prompt: { ...unwrap(store.prompt) }, cursor: input.cursorOffset })
        resetComposer()
      }
      route.navigate({
        type: "session",
        sessionID,
      })
    }
    if (finishMoveProgress) move.finishSubmit()
    return true
  }

  function pasteText(text: string, virtualText: string) {
    const currentOffset = input.cursorOffset
    const extmarkStart = currentOffset
    const extmarkEnd = extmarkStart + measure(virtualText)

    input.insertText(virtualText + " ")

    const extmarkId = input.extmarks.create({
      start: extmarkStart,
      end: extmarkEnd,
      virtual: true,
      styleId: pasteStyleId,
      typeId: promptPartTypeId,
      data: { pasted: text, label: virtualText },
    })

    setStore(
      produce((draft) => {
        const index = draft.prompt.pasted.length
        draft.prompt.pasted.push({
          text,
          source: { start: extmarkStart, end: extmarkEnd, text: virtualText },
        })
        draft.extmarkToPart.set(extmarkId, { type: "pasted", index })
      }),
    )
  }

  function expandPastedText(extmarkId: number) {
    const extmark = input.extmarks.get(extmarkId)
    const ref = store.extmarkToPart.get(extmarkId)
    if (!extmark || ref?.type !== "pasted") return false
    const part = store.prompt.pasted[ref.index]
    if (!part) return false

    input.setSelection(extmark.start, extmark.end)
    input.insertText(part.text)
    return true
  }

  async function pasteInputText(text: string, changed: () => boolean) {
    const normalizedText = stripAnsiSequences(text).replace(/\r\n?/g, "\n")
    const pastedContent = normalizedText.trim()
    const attachments = await resolvePastedAttachments(pastedContent, terminalEnvironment.platform, richMedia())
    const oversized =
      !attachments && richMedia() ? await oversizedPastedVideo(pastedContent, terminalEnvironment.platform) : undefined
    if (changed()) return
    if (oversized)
      toast.show({
        message: t(lang(), "prompt.oversized", { file: path.basename(oversized) }),
        variant: "warning",
      })
    if (attachments) {
      attachments.forEach((attachment) => {
        if (attachment.type === "text") {
          pasteText(attachment.content, `[SVG: ${attachment.filename || "image"}]`)
          return
        }
        pasteAttachment(attachment)
      })
      return
    }

    const lineCount = (pastedContent.match(/\n/g)?.length ?? 0) + 1
    if ((lineCount >= 3 || pastedContent.length > 150) && config.prompt?.paste !== "full") {
      const extmark = input.extmarks.getAllForTypeId(promptPartTypeId).find((extmark) => {
        const ref = store.extmarkToPart.get(extmark.id)
        return (
          (extmark.end === input.cursorOffset || extmark.end + 1 === input.cursorOffset) &&
          ref?.type === "pasted" &&
          store.prompt.pasted[ref.index]?.text === pastedContent
        )
      })
      if (extmark && expandPastedText(extmark.id)) return
      pasteText(pastedContent, `[Pasted ~${lineCount} lines]`)
      return
    }

    input.insertText(normalizedText)
  }

  function pasteAttachment(file: { filename?: string; uri: string; path?: string }) {
    const currentOffset = input.cursorOffset
    const extmarkStart = currentOffset
    const virtualText = promptAttachmentLabel(store.prompt.files, { uri: file.uri, name: file.filename })
    const extmarkEnd = extmarkStart + measure(virtualText)
    const textToInsert = virtualText + " "

    input.insertText(textToInsert)

    const part: NonNullable<PromptInfo["files"]>[number] = {
      uri: file.uri,
      name: file.filename,
      path: file.path,
      mention: {
        start: extmarkStart,
        end: extmarkEnd,
        text: virtualText,
      },
    }
    const extmarkId = input.extmarks.create({
      start: extmarkStart,
      end: extmarkEnd,
      virtual: true,
      styleId: pasteStyleId,
      typeId: promptPartTypeId,
      data: { file: part } satisfies ChipData,
    })

    setStore(
      produce((draft) => {
        const files = (draft.prompt.files ??= [])
        const index = files.length
        files.push(part)
        draft.extmarkToPart.set(extmarkId, { type: "file", index })
      }),
    )
  }

  function clearPrompt() {
    if (
      store.prompt.text.trim().length >= DRAFT_RETENTION_MIN_CHARS ||
      store.prompt.pasted.length > 0 ||
      (store.prompt.files?.length ?? 0) > 0 ||
      (store.prompt.agents?.length ?? 0) > 0
    ) {
      history.append({
        ...store.prompt,
        mode: store.mode,
      })
    }
    resetComposer()
  }

  // Keep the last resolved prompt display visible while destination catalogs load;
  // availability and submission still use the live location-scoped catalog.
  const promptDisplay = createMemo<{
    agentLabel: string | undefined
    agentColor: RGBA | undefined
    modelLabel: string
    providerLabel: string
    variant: string | undefined
  }>(
    (previous) => {
      const location = currentLocation.ref ?? data.location.default()
      const sessionLocation = props.sessionID ? data.session.get(props.sessionID)?.location : location
      if (!sessionLocation || locationKey(sessionLocation) !== locationKey(location)) return previous

      const loading = data.location.agent.list(location) === undefined || !local.model.catalogReady
      const error = currentLocation.error
      const failed = error && locationKey(error.location) === locationKey(location)
      if (loading && !failed) return previous

      const agent = local.agent.current()
      const model = local.model.parsed()
      return {
        agentLabel: agent ? Locale.titlecase(agent.id) : undefined,
        agentColor: agent ? local.agent.color(agent.id) : undefined,
        modelLabel: model.model,
        providerLabel: model.provider,
        variant: local.model.variant.current(),
      }
    },
    {
      agentLabel: undefined,
      agentColor: undefined,
      modelLabel: local.model.parsed().model,
      providerLabel: local.model.parsed().provider,
      variant: undefined,
    },
  )
  // What the workspace's limits leave for the selected model, once it is running low. Only OpenCode Console limits
  // models, so only a model it serves loads them.
  const limits = useUsageLimits()
  createEffect(() => {
    const selected = local.model.current()
    if (selected && limits.served(selected.providerID) && limits.info() === undefined) limits.load()
  })
  const limit = createMemo(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    return model ? limitLabel(limits.usage(model), model) : undefined
  })
  const highlight = createMemo(() => {
    if (muted()) return theme.border.base
    if (store.mode === "shell")
      // The new designs' interactive color matches the first agent's, so shell takes the second categorical color.
      return newDesigns() ? (theme.categorical[1] ?? theme.categorical[0])[400] : theme.text.action.primary.selected
    return promptDisplay().agentColor ?? theme.border.base
  })
  const agentLabel = createMemo(() => (store.mode === "shell" ? "Shell" : promptDisplay().agentLabel))
  const animateMetadata = !revealedPromptMetadata.has(local)
  const metadataAnimationsEnabled = () => animationsEnabled() && animateMetadata
  const agentMetaAlpha = createFadeIn(() => !!agentLabel(), metadataAnimationsEnabled)
  const modelMetaAlpha = createFadeIn(
    () => !!promptDisplay().agentLabel && store.mode === "normal",
    metadataAnimationsEnabled,
  )
  const variantMetaAlpha = createFadeIn(
    () => !!promptDisplay().agentLabel && store.mode === "normal" && !!promptDisplay().variant,
    metadataAnimationsEnabled,
  )
  createEffect(() => {
    if (agentLabel()) revealedPromptMetadata.add(local)
  })
  const borderHighlight = createMemo(() => tint(theme.border.base, highlight(), agentMetaAlpha()))
  const footerInput = () => ({
    sessionID: props.sessionID,
    mode: store.mode,
    showDetails: store.interrupt === 0 || dimensions().width >= 80,
    sidebarVisible: props.sidebarVisible === true,
  })

  const placeholderText = createMemo(() => {
    const value = (() => {
      if (store.mode === "shell") {
        if (!shell().length) return undefined
        return `${t(config.language, "prompt.run")} "${shell()[store.placeholder % shell().length]}"`
      }
      if (!list().length) return undefined
      return `${t(config.language, "prompt.ask")} "${list()[store.placeholder % list().length]}"`
    })()
    if (!value) return undefined
    const width = dimensions().width < 44 ? dimensions().width - 5 : Math.min(75, dimensions().width - 4) - 5
    return Locale.takeWidth(value, Math.max(1, width)).trimEnd()
  })
  const footerLocation = createMemo(() => {
    if (!props.sessionID) {
      // No session yet: show where the next session will be created.
      return currentLocation.ref ?? data.location.default()
    }
    if (status() !== "idle") return
    return data.session.get(props.sessionID)?.location
  })
  const locationLabel = createMemo(() => {
    const pending = pendingDirectory()
    const location = pending ? { directory: pending } : footerLocation()
    if (!location) return
    const directory = abbreviateHome(location.directory, paths.home)
    const branch = data.location.vcs.info(location)?.branch.current
    return branch ? `${directory}:${branch}` : directory
  })
  const [locationWidth, setLocationWidth] = createSignal(dimensions().width)
  const locationLabelDisplay = createMemo(() => {
    const label = locationLabel()
    if (!label) return
    return truncateFilePath(label, locationWidth())
  })
  const locationActions = useWorkingDirectoryActions({
    directory: () => footerLocation()?.directory,
    onMove: () => void move.open(),
  })

  const spinnerDef = createMemo(() => {
    const color = promptDisplay().agentColor ?? theme.border.base
    return {
      frames: createFrames({
        color,
        style: "blocks",
        inactiveFactor: 0.6,
        // enableFading: false,
        minAlpha: 0.3,
      }),
      color: createColors({
        color,
        style: "blocks",
        inactiveFactor: 0.6,
        // enableFading: false,
        minAlpha: 0.3,
      }),
    }
  })
  const maxHeight = createMemo(() => Math.max(6, Math.floor(dimensions().height / 3)))

  const promptBg = createMemo(() => theme.decrease(theme.background.raised.base))
  const rounded = createMemo(() => config.prompt?.box !== "normal")

  // Rounded keeps the footer inside the fill; normal (upstream layout) puts it
  // below the rail foot on the page background. One component, two placements.
  const FooterRow = (props: { padded: boolean }) => (
    <box
      flexDirection="row"
      justifyContent="space-between"
      gap={2}
      paddingLeft={props.padded ? (dimensions().width < 44 ? 1 : 2) : 0}
      paddingRight={props.padded ? (dimensions().width < 44 ? 1 : 2) : 0}
      paddingTop={0}
      paddingBottom={0}
    >
      <Slot path="prompt.footer" input={footerInput()}>
        <Slot path="prompt.footer.status" input={footerInput()}>
          <box
            flexGrow={1}
            flexShrink={1}
            minWidth={0}
            onSizeChange={function (this: BoxRenderable) {
              const width = this.width
              queueMicrotask(() => setLocationWidth(width))
            }}
          >
            <Show when={speaking()}>
              <text fg={theme.hue.accent[500]} wrapMode="none">
                🔊
              </text>
              <text fg={theme.hue.accent[500]} wrapMode="none">
                {" "}
              </text>
            </Show>
            <Switch>
              <Match when={improving()}>
                <box flexDirection="row" gap={1} flexGrow={1} justifyContent="flex-start">
                  <Spinner color={theme.hue.accent[500]}>improving…</Spinner>
                </box>
              </Match>
              <Match when={status() === "running"}>
                <box flexDirection="row" gap={1} flexGrow={1} justifyContent="flex-start">
                  <box marginLeft={1}>
                    <Show when={config.animations ?? true} fallback={<text fg={theme.text.muted}>[⋯]</text>}>
                      <spinner
                        color={stalled() ? theme.text.feedback.error.base : spinnerDef().color}
                        frames={spinnerDef().frames}
                        interval={40}
                      />
                    </Show>
                  </box>
                  <PromptInterruptStatus
                    armed={store.interrupt > 0}
                    animations={animationsEnabled()}
                    text={theme.text.base}
                    subdued={theme.text.muted}
                    warning={theme.text.feedback.warning.base}
                    flash={theme.decrease(theme.text.feedback.warning.base, 2)}
                  />
                </box>
              </Match>
              <Match when={move.progress()}>
                {(progress) => (
                  <box paddingLeft={3} height={1} minHeight={0} flexShrink={1}>
                    <Spinner color={theme.hue.accent[500]}>
                      {progress()}
                      <span style={{ fg: theme.text.muted }}>{".".repeat(move.creatingDots())}</span>
                    </Spinner>
                  </box>
                )}
              </Match>
              <Match when={move.pendingNew()}>
                <box paddingLeft={3} height={1} minHeight={0} flexShrink={1}>
                  <text fg={theme.hue.accent[500]} wrapMode="none" truncate>
                    (new worktree)
                  </text>
                </box>
              </Match>
              <Match when={true}>
                <Show when={locationLabelDisplay()} fallback={<text />}>
                  {(location) => (
                    <text
                      id="prompt.footer.location"
                      fg={locationActions.hovered() ? theme.text.base : theme.text.muted}
                      wrapMode="none"
                      truncate
                      flexGrow={1}
                      flexShrink={1}
                      onMouseOver={locationActions.onMouseOver}
                      onMouseOut={locationActions.onMouseOut}
                      onMouseUp={locationActions.onMouseUp}
                    >
                      {location()}
                    </text>
                  )}
                </Show>
              </Match>
            </Switch>
          </box>
        </Slot>
        <Slot path="prompt.footer.file" input={footerInput()}>
          <Show when={editorContextLabelState() !== "none" ? editorFileLabelDisplay() : undefined}>
            {(file) => (
              <text
                wrapMode="none"
                truncate
                flexShrink={1}
                fg={editorContextLabelState() === "pending" ? theme.hue.accent[500] : theme.text.muted}
              >
                {file()}
              </text>
            )}
          </Show>
        </Slot>
      </Slot>
    </box>
  )

  return (
    <>
      <box ref={(r: BoxRenderable) => (anchor = r)} visible={props.visible !== false} width="100%">
        <box width="100%" flexDirection="column">
          <Show when={call.active()}>
            <box
              height={1}
              flexShrink={0}
              paddingLeft={2}
              onMouseUp={() => call.stop()}
              title="Voice call active — click to stop"
            >
              <text fg={call.phase() === "recording" ? theme.text.feedback.error.base : theme.text.feedback.warning.base} wrapMode="none" truncate>
                ● CALL {call.phase()} — click to stop
              </text>
            </box>
          </Show>
          <Show when={rounded()}>
            <box flexDirection="row" height={1} flexShrink={0}>
              <text fg={borderHighlight()} bg={promptBg()}>
                ╭
              </text>
              <box
                flexGrow={1}
                height={1}
                border={["bottom"]}
                borderColor={borderHighlight()}
                backgroundColor={promptBg()}
                customBorderChars={{ ...EmptyBorder, horizontal: "─" }}
              />
              <text fg={borderHighlight()} bg={promptBg()}>
                ╮
              </text>
            </box>
          </Show>
          <box
            width="100%"
            border={rounded() ? ["left", "right"] : ["left"]}
            borderColor={borderHighlight()}
            backgroundColor={rounded() ? promptBg() : undefined}
            customBorderChars={
              rounded() ? { ...EmptyBorder, vertical: "│" } : { ...SplitBorder.customBorderChars, bottomLeft: "╹" }
            }
          >
            <box flexGrow={1} flexDirection="column" minHeight={0}>
              <box
                paddingLeft={dimensions().width < 44 ? 1 : 2}
                paddingRight={dimensions().width < 44 ? 1 : 2}
                paddingTop={1}
                flexShrink={0}
                flexGrow={1}
                width="100%"
                backgroundColor={rounded() ? undefined : promptBg()}
              >
                <Slot path="prompt.header" input={footerInput()} />
                <Show when={richMedia() && config.prompt?.image_preview !== false && draftMedia().length > 0}>
                  <box
                    width="100%"
                    flexShrink={0}
                    paddingBottom={1}
                    onSizeChange={function (this: BoxRenderable) {
                      setPreviewWidth(this.width)
                    }}
                  >
                    <MediaStrip
                      items={draftMedia()}
                      width={previewWidth()}
                      height={imagePreviewHeight()}
                      onOpen={(index) => media.openViewer(draftMedia(), index)}
                    />
                  </box>
                </Show>
                <Show when={!richMedia() && config.prompt?.image_preview && visibleImageAttachments().length > 0}>
                  <box
                    width="100%"
                    height={imagePreviewHeight() + 1}
                    flexDirection="row"
                    flexShrink={0}
                    justifyContent="flex-start"
                    gap={1}
                    paddingBottom={1}
                  >
                    <For each={visibleImageAttachments()}>
                      {(file, index) => {
                        const [failed, setFailed] = createSignal(false)
                        return (
                          <box
                            width={imagePreviewWidth()}
                            height={imagePreviewHeight()}
                            flexBasis={imagePreviewWidth()}
                            flexShrink={1}
                            onMouseUp={(event: MouseEvent) => {
                              if (event.button !== 0) return
                              event.stopPropagation()
                              openImagePreview(index())
                            }}
                          >
                            <Show
                              when={!failed()}
                              fallback={
                                <box width="100%" height="100%" alignItems="center" justifyContent="center">
                                  <text fg={theme.text.muted}>{t(lang(), "media.noPreviewShort")}</text>
                                </box>
                              }
                            >
                              <image
                                id={`prompt-image-preview-${index()}`}
                                source={file.uri}
                                fit="cover"
                                protocol="auto"
                                width="100%"
                                height="100%"
                                onError={() => setFailed(true)}
                              />
                            </Show>
                          </box>
                        )
                      }}
                    </For>
                    <Show when={imageAttachments().length > visibleImageAttachments().length}>
                      <box
                        width={8}
                        height={imagePreviewHeight()}
                        flexBasis={8}
                        flexShrink={1}
                        alignItems="center"
                        justifyContent="center"
                        onMouseUp={(event: MouseEvent) => {
                          if (event.button !== 0) return
                          event.stopPropagation()
                          openImagePreview(visibleImageAttachments().length)
                        }}
                      >
                        <text fg={theme.text.muted} wrapMode="none" truncate>
                          +{imageAttachments().length - visibleImageAttachments().length} more
                        </text>
                      </box>
                    </Show>
                  </box>
                </Show>
                <textarea
                  id="prompt-input"
                  width="100%"
                  placeholder={placeholderText()}
                  placeholderColor={theme.text.muted}
                  textColor={muted() ? theme.text.muted : theme.text.base}
                  focusedTextColor={muted() ? theme.text.muted : theme.text.base}
                  minHeight={1}
                  maxHeight={maxHeight()}
                  cursorStyle={cursorStyle()}
                  onContentChange={() => {
                    const value = input.plainText
                    setStore("prompt", "text", value)
                    auto()?.onInput(value)
                    syncExtmarksWithPromptParts()
                    setCursorVersion((value) => value + 1)
                  }}
                  onCursorChange={() => setCursorVersion((value) => value + 1)}
                  onKeyDown={(e: { preventDefault(): void }) => {
                    if (disabled()) {
                      e.preventDefault()
                      return
                    }
                  }}
                  onSubmit={() => {
                    if (disabled()) return
                    // IME: double-defer so the last composed character (e.g. Korean
                    // hangul) is flushed to plainText before we read it for submission.
                    setTimeout(() => setTimeout(() => submit(), 0), 0)
                  }}
                  onPaste={(event: PasteEvent) => {
                    if (disabled()) {
                      event.preventDefault()
                      return
                    }

                    // Normalize line endings at the boundary
                    // Windows ConPTY/Terminal often sends CR-only newlines in bracketed paste
                    // Replace CRLF first, then any remaining CR
                    const normalizedText = decodePasteBytes(event.bytes).replace(/\r\n/g, "\n").replace(/\r/g, "\n")

                    // Windows Terminal <1.25 can surface image-only clipboard as an
                    // empty bracketed paste. Windows Terminal 1.25+ does not.
                    if (event.bytes.byteLength === 0) {
                      keymap.dispatch("prompt.paste")
                      return
                    }

                    // Once we cross an async boundary below, the terminal may perform its
                    // default paste unless we suppress it first and handle insertion ourselves.
                    event.preventDefault()

                    void enqueuePaste((changed) => pasteInputText(normalizedText, changed))
                  }}
                  ref={(r: TextareaRenderable) => {
                    input = r
                    Object.assign(r, {
                      getClipboardText: (text: string) => {
                        const range = r.getSelection()
                        // A selection spanning other renderables is not indexed relative to this textarea.
                        if (!range || text !== r.getSelectedText()) {
                          return expandPastedTextPlaceholders(text, store.prompt.pasted)
                        }
                        const parts = store.prompt.pasted.flatMap(({ source, text }) => {
                          if (source.start < range.start || source.end > range.end) return []
                          return [{ start: source.start - range.start, end: source.end - range.start, text }]
                        })
                        return expandTrackedPastedText(text, parts, renderer.widthMethod)
                      },
                    })
                    setInputTarget(r)
                    if (promptPartTypeId === 0) {
                      promptPartTypeId = input.extmarks.registerType("prompt-part")
                    }
                    props.ref?.(ref)
                  }}
                  onMouseDown={(r: MouseEvent) => {
                    if (disabled()) {
                      r.preventDefault()
                      return
                    }
                    if (r.button === MouseButton.RIGHT) {
                      r.preventDefault()
                      r.stopPropagation()
                      setContextMenu({ x: r.x, y: r.y })
                      return
                    }
                    if (r.button !== 0) return
                    r.target?.focus()
                    const extmark = input.extmarks
                      .getAtOffset(input.cursorOffset)
                      .find((item) => store.extmarkToPart.get(item.id)?.type === "pasted")
                    if (!extmark || !expandPastedText(extmark.id)) return
                    r.preventDefault()
                    r.stopPropagation()
                  }}
                  focusedBackgroundColor="transparent"
                  cursorColor={disabled() ? theme.background.raised.base : theme.text.base}
                  syntaxStyle={syntax()}
                />
                <Show when={contextMenu()}>
                  {(position) => (
                    <PromptContextMenu
                      x={position().x}
                      y={position().y}
                      actions={contextMenuActions()}
                      onClose={() => setContextMenu(undefined)}
                    />
                  )}
                </Show>
                <box
                  flexDirection="row"
                  flexShrink={0}
                  paddingTop={rounded() ? 0 : 1}
                  gap={1}
                  justifyContent="space-between"
                >
                  <PromptMetadataRow
                    mode={store.mode}
                    agent={agentLabel()}
                    auto={local.permission.mode === "autoaccept"}
                    model={promptDisplay().modelLabel}
                    provider={promptDisplay().providerLabel}
                    variant={promptDisplay().variant}
                    limit={limit()}
                    muted={!!muted()}
                    highlight={highlight()}
                    agentAlpha={agentMetaAlpha()}
                    modelAlpha={modelMetaAlpha()}
                    variantAlpha={variantMetaAlpha()}
                    keymap={keymap}
                  />
                  <box
                    flexShrink={0}
                    onMouseOver={() => setDictateHovered(true)}
                    onMouseOut={() => setDictateHovered(false)}
                    onMouseUp={(event) => {
                      if (event.button !== 0 || disabled()) return
                      event.stopPropagation()
                      void dictate.toggle()
                    }}
                    title="Dictate (one-time): click to record, click again to stop"
                  >
                    <text
                      fg={
                        dictate.phase() === "recording"
                          ? theme.text.feedback.error.base
                          : dictateHovered()
                            ? theme.text.base
                            : theme.text.muted
                      }
                      wrapMode="none"
                    >
                      🎤
                    </text>
                  </box>
                </box>
              </box>
              <Show when={rounded()}>
                <FooterRow padded />
              </Show>
            </box>
          </box>
          <Show when={!rounded()}>
            <box
              height={1}
              border={["left"]}
              borderColor={borderHighlight()}
              customBorderChars={{
                ...EmptyBorder,
                vertical: promptBg().a !== 0 ? "╹" : " ",
              }}
            >
              <box
                height={1}
                border={["bottom"]}
                borderColor={promptBg()}
                customBorderChars={
                  promptBg().a !== 0
                    ? {
                        ...EmptyBorder,
                        horizontal: "▀",
                      }
                    : {
                        ...EmptyBorder,
                        horizontal: " ",
                      }
                }
              />
            </box>
            <FooterRow padded={false} />
          </Show>
          <Show when={rounded()}>
            <box flexDirection="row" height={1} flexShrink={0}>
              <text fg={borderHighlight()} bg={promptBg()}>
                ╰
              </text>
              <box
                flexGrow={1}
                height={1}
                border={["top"]}
                borderColor={borderHighlight()}
                backgroundColor={promptBg()}
                customBorderChars={{ ...EmptyBorder, horizontal: "─" }}
              />
              <text fg={borderHighlight()} bg={promptBg()}>
                ╯
              </text>
            </box>
          </Show>
        </box>
      </box>
      <Autocomplete
        sessionID={props.sessionID}
        argumentAutocomplete={(command) => (command.id === "session.cd" ? "directory" : undefined)}
        directoryOptions={(query): AutocompleteOption[] => {
          if (query !== "") return []
          const projectID =
            (props.sessionID ? data.session.get(props.sessionID)?.projectID : undefined) ??
            data.location.info()?.project.id
          if (!projectID) return []
          return directoryRecents.list(projectID).map((item) => {
            const value = directoryRecentValue(item.directory, paths.home)
            return {
              display: value,
              value,
              description: "recent",
              isDirectory: true,
              path: value,
              absolute: item.directory,
              destructive: {
                id: item.directory,
                confirm: "Press ctrl+d to confirm",
                run: () => directoryRecents.remove(projectID, item.directory),
              },
            }
          })
        }}
        ref={(r) => {
          setAuto(() => r)
        }}
        anchor={() => anchor}
        input={() => input}
        setPrompt={(cb) => {
          setStore("prompt", produce(cb))
        }}
        setExtmark={(part, extmarkId) => {
          setStore("extmarkToPart", (map: Map<number, PromptPartRef>) => {
            const newMap = new Map(map)
            newMap.set(extmarkId, part)
            return newMap
          })
        }}
        value={store.prompt.text}
        fileStyleId={fileStyleId}
        agentStyleId={agentStyleId}
        skillStyleId={skillStyleId}
        hasSkill={(id) => store.prompt.skills?.some((skill) => skill.id === id) ?? false}
        promptPartTypeId={() => promptPartTypeId}
      />
    </>
  )
}
