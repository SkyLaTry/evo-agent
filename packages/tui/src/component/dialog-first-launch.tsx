import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { useConfig } from "../config"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useLocal } from "../context/local"
import { useDialog } from "../ui/dialog"
import { Keymap } from "../context/keymap"
import { t } from "../i18n"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import type { RGBA } from "@opentui/core"
import { DialogIntegration } from "./dialog-integration"
import { DialogHfSearch } from "./dialog-hf-search"
import {
  LOCAL_AI_MODELS,
  type DownloadHandle,
  type DownloadProgress,
  type HostHardware,
  type LocalModelFile,
  type LocalModelSpec,
  type RunLevel,
  detectLocalModels,
  downloadLocalModel,
  findYsrModelId,
  formatGb,
  hardwareVerdict,
  partStem,
  readHardware,
  warmupYsrEngine,
  ysrModelsDir,
  ysrRunning,
} from "../util/local-models"

type Step = "choose" | "free" | "local" | "downloading" | "learn"

interface Choice {
  readonly label: string
  readonly hint?: string
  /** Hint colour override (runnability badges); defaults to muted. */
  readonly hintColor?: RGBA
  readonly run: () => void
  readonly disabled?: boolean
}

/**
 * The first-launch model gate: when no local AI models exist on this machine,
 * it offers the three ways in — a free online model to test with, a fully
 * local setup (downloaded models plus a curated starter ladder with live
 * runnability badges), or a plain-language explanation of online vs local AI.
 * Downloads land in the Yodia Smart Router store, where its catalog scan
 * registers them; the picked model is then selected and warmed up in place.
 */
export function FirstLaunchModels(props: {
  onDone: (result: { skipped?: boolean; choice?: string; modelId?: string }) => void
}) {
  const theme = useTheme()
  const config = useConfig().data
  const data = useData()
  const location = useLocation()
  const local = useLocal()
  const dialog = useDialog()
  const lang = () => config.language
  const dimensions = useTerminalDimensions()

  const [step, setStep] = createSignal<Step>("choose")
  const [selected, setSelected] = createSignal(0)
  const [hardware, setHardware] = createSignal<HostHardware | undefined>(undefined)
  const [localFiles, setLocalFiles] = createSignal<LocalModelFile[]>([])
  const [downloadSpec, setDownloadSpec] = createSignal<LocalModelSpec | undefined>(undefined)
  const [progress, setProgress] = createSignal<DownloadProgress | undefined>(undefined)
  const [downloadHandle, setDownloadHandle] = createSignal<DownloadHandle | undefined>(undefined)
  const [downloadState, setDownloadState] = createSignal<"running" | "done" | "failed">("running")
  const [downloadNote, setDownloadNote] = createSignal<string | undefined>(undefined)

  // Hardware + on-disk models are read when the local view opens, never on
  // the first paint (a slow probe must not delay the TUI).
  createEffect(() => {
    if (step() !== "local") return
    setHardware(readHardware(ysrModelsDir()))
    setLocalFiles(detectLocalModels())
  })

  const freeModels = createMemo(() =>
    (data.location.model.list(location.ref) ?? []).filter((item) => item.providerID === "opencode").slice(0, 5),
  )

  const badgeColor = (level: RunLevel) => {
    if (level === "will") return theme.text.feedback.success.base
    if (level === "likely") return theme.text.base
    if (level === "slow") return theme.text.feedback.warning.base
    return theme.text.feedback.error.base
  }
  const badgeText = (level: RunLevel) =>
    t(lang(), level === "will" ? "firstLaunch.badge.will" : level === "likely" ? "firstLaunch.badge.likely" : level === "slow" ? "firstLaunch.badge.slow" : "firstLaunch.badge.no")

  const verdictOf = (spec: LocalModelSpec): RunLevel => hardwareVerdict(spec.totalBytes, hardware() ?? { vramFreeBytes: undefined, ramAvailableBytes: undefined, diskFreeBytes: undefined })

  const selectModel = (providerID: string, modelID: string) => {
    local.model.set({ providerID, modelID })
  }

  /** Select a model in the router and warm it up; resolves when the pick is live. */
  const selectAndWarm = async (stems: readonly string[]) => {
    if (!(await ysrRunning())) return undefined
    const id = await findYsrModelId(stems)
    if (!id) return undefined
    selectModel("yodia-smart-router", id)
    void warmupYsrEngine(id)
    return id
  }

  const startDownload = (spec: LocalModelSpec) => {
    setDownloadSpec(spec)
    setProgress(undefined)
    setDownloadState("running")
    setDownloadNote(undefined)
    setStep("downloading")
    const handle = downloadLocalModel(spec, setProgress)
    setDownloadHandle(handle)
    void handle.promise.then(
      async () => {
        setDownloadState("done")
        const stems = spec.parts.map((part) => partStem(part.url))
        const id = await selectAndWarm(stems)
        if (id) {
          props.onDone({ choice: "local", modelId: id })
          return
        }
        setDownloadNote(t(lang(), "firstLaunch.download.ysrOff"))
      },
      (error: unknown) => {
        setDownloadState("failed")
        setDownloadNote(error instanceof Error ? error.message : String(error))
      },
    )
  }

  const chooseStepChoices = (): Choice[] => [
    {
      label: t(lang(), "firstLaunch.choice.free"),
      hint: t(lang(), "firstLaunch.choice.free.hint"),
      run: () => setStep("free"),
    },
    {
      label: t(lang(), "firstLaunch.choice.local"),
      hint: t(lang(), "firstLaunch.choice.local.hint"),
      run: () => setStep("local"),
    },
    {
      label: t(lang(), "firstLaunch.choice.help"),
      hint: t(lang(), "firstLaunch.choice.help.hint"),
      run: () => setStep("learn"),
    },
  ]

  const freeChoices = (): Choice[] => [
    ...freeModels().map((item) => ({
      label: item.name || item.id,
      hint: item.limit?.context ? `${Math.round(item.limit.context / 1000)}k ctx` : undefined,
      run: () => {
        selectModel("opencode", item.id)
        props.onDone({ choice: "free", modelId: item.id })
      },
    })),
    {
      label: t(lang(), "firstLaunch.free.continue"),
      hint: freeModels()[0] ? freeModels()[0].name || freeModels()[0].id : undefined,
      disabled: freeModels().length === 0,
      run: finishFree,
    },
    { label: t(lang(), "firstLaunch.back"), run: () => setStep("choose") },
  ]

  const finishFree = () => {
    const first = freeModels()[0]
    if (!first) return
    selectModel("opencode", first.id)
    props.onDone({ choice: "free", modelId: first.id })
  }

  const localChoices = (): Choice[] => {
    const fileChoices: Choice[] = localFiles().map((file) => ({
      label: file.id,
      hint: formatGb(file.bytes),
      run: () => {
        void selectAndWarm([file.id]).then((id) => {
          if (id) props.onDone({ choice: "local", modelId: id })
          else setDownloadNote(t(lang(), "firstLaunch.download.ysrOff"))
        })
      },
    }))
    const curated: Choice[] = LOCAL_AI_MODELS.map((spec) => {
      const level = verdictOf(spec)
      return {
        label: `${spec.name} · ${formatGb(spec.totalBytes)}`,
        hint: badgeText(level),
        hintColor: badgeColor(level),
        disabled: level === "no",
        run: () => startDownload(spec),
      }
    })
    // The full Hugging Face catalog, one dialog layer above the gate: the
    // gate's keymap pauses while the dialog stack is open.
    const browse: Choice = {
      label: t(lang(), "firstLaunch.local.browse"),
      run: () =>
        dialog.replace(() => <DialogHfSearch onBack={() => dialog.clear()} onClose={() => dialog.clear()} />),
    }
    return [...fileChoices, ...curated, browse, { label: t(lang(), "firstLaunch.back"), run: () => setStep("choose") }]
  }

  const downloadingChoices = (): Choice[] => {
    if (downloadState() === "running") return [{ label: t(lang(), "firstLaunch.download.cancel"), run: () => cancelDownload() }]
    if (downloadState() === "failed")
      return [
        { label: t(lang(), "firstLaunch.download.retry"), run: () => downloadSpec() && startDownload(downloadSpec()!) },
        { label: t(lang(), "firstLaunch.back"), run: () => setStep("local") },
      ]
    return [{ label: t(lang(), "firstLaunch.done"), run: () => props.onDone({ choice: "local" }) }]
  }

  const cancelDownload = () => {
    downloadHandle()?.cancel()
    setDownloadState("failed")
    setDownloadNote(t(lang(), "firstLaunch.download.cancelled"))
    setStep("local")
  }

  const learnChoices = (): Choice[] => [
    { label: t(lang(), "firstLaunch.learn.tryFree"), run: () => setStep("free") },
    { label: t(lang(), "firstLaunch.learn.goLocal"), run: () => setStep("local") },
    {
      label: t(lang(), "firstLaunch.learn.connectOwn"),
      run: () =>
        dialog.replace(() => (
          <DialogIntegration
            onConnected={() => {
              dialog.clear()
              props.onDone({ choice: "connect" })
            }}
          />
        )),
    },
    { label: t(lang(), "firstLaunch.back"), run: () => setStep("choose") },
  ]

  const choices = createMemo<Choice[]>(() => {
    switch (step()) {
      case "choose":
        return chooseStepChoices()
      case "free":
        return freeChoices()
      case "local":
        return localChoices()
      case "downloading":
        return downloadingChoices()
      case "learn":
        return learnChoices()
    }
  })

  const skip = () => props.onDone({ skipped: true })

  Keymap.createLayer(() => ({
    mode: "global" as const,
    enabled: () => dialog.stack.length === 0,
    commands: [
      { bind: "up", title: t(lang(), "onboarding.prevChoice"), group: "FirstLaunch", run: () => move(-1) },
      { bind: "down", title: t(lang(), "onboarding.nextChoice"), group: "FirstLaunch", run: () => move(1) },
      { bind: "return", title: t(lang(), "onboarding.chooseStep"), group: "FirstLaunch", run: () => void choose() },
      { bind: "escape", title: t(lang(), "firstLaunch.escape"), group: "FirstLaunch", run: () => (step() === "downloading" ? cancelDownload() : skip()) },
    ],
  }))

  function move(delta: number) {
    const count = choices().filter((choice) => !choice.disabled).length
    if (count === 0) return
    setSelected((value) => {
      let next = value
      for (let guard = 0; guard < choices().length; guard++) {
        next = (next + delta + choices().length) % choices().length
        if (!choices()[next]?.disabled) return next
      }
      return value
    })
  }

  function choose() {
    // Enter on a disabled row does nothing — the badge already explains why;
    // silently running a different model would surprise the user.
    const current = choices()[selected()]
    if (current && !current.disabled) current.run()
  }

  // Reset the cursor whenever the view or its data changes, so the highlight
  // never points at a stale row.
  createEffect(() => {
    step()
    localFiles()
    setSelected(0)
  })

  const heading = () => {
    switch (step()) {
      case "choose":
        return t(lang(), "firstLaunch.title")
      case "free":
        return t(lang(), "firstLaunch.free.title")
      case "local":
        return t(lang(), "firstLaunch.local.title")
      case "downloading":
        return downloadSpec()
          ? `${t(lang(), "firstLaunch.downloading.title")}: ${downloadSpec()!.name}`
          : t(lang(), "firstLaunch.downloading.title")
      case "learn":
        return t(lang(), "firstLaunch.learn.title")
    }
  }

  const progressText = (): string => {
    const current = progress()
    if (!current) return "…"
    const fraction = current.bytesTotal > 0 ? current.bytesDone / current.bytesTotal : 0
    const filled = Math.round(fraction * 24)
    const bar = "█".repeat(filled) + "░".repeat(Math.max(0, 24 - filled))
    const speed = current.bytesPerSecond > 0 ? ` · ${(current.bytesPerSecond / 1e6).toFixed(0)} MB/s` : ""
    const part = current.partCount > 1 ? ` · ${t(lang(), "firstLaunch.download.part", { index: String(current.partIndex), count: String(current.partCount) })}` : ""
    return `[${bar}] ${Math.round(fraction * 100)}% · ${formatGb(current.bytesDone)} / ${formatGb(current.bytesTotal)}${speed}${part}`
  }

  return (
    <box flexGrow={1} alignItems="center" justifyContent="center" paddingLeft={2} paddingRight={2}>
      <box width="100%" maxWidth={78}>
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={theme.text.base}>
            <b>{heading()}</b>
          </text>
          <Show when={step() !== "downloading"}>
            <text fg={theme.text.muted} onMouseUp={skip}>
              {t(lang(), "onboarding.escSkip")}
            </text>
          </Show>
        </box>
        <box height={1} flexShrink={0} />

        <Show when={step() === "choose"}>
          <text fg={theme.text.muted} wrapMode="word">
            {t(lang(), "firstLaunch.subtitle")}
          </text>
          <box height={1} flexShrink={0} />
        </Show>

        <Show when={step() === "free"}>
          <text fg={theme.text.muted} wrapMode="word">
            {t(lang(), "firstLaunch.free.desc")}
          </text>
          <box height={1} flexShrink={0} />
        </Show>

        <Show when={step() === "local" && localFiles().length > 0}>
          <text fg={theme.text.muted}>{t(lang(), "firstLaunch.local.downloaded")}</text>
          <box height={1} flexShrink={0} />
        </Show>
        <Show when={step() === "local"}>
          <text fg={theme.text.muted}>{t(lang(), "firstLaunch.local.curated")}</text>
          <box height={1} flexShrink={0} />
          <box flexDirection="column">
            <For each={LOCAL_AI_MODELS}>
              {(spec) =>
                spec.noteKey && (
                  <text fg={theme.text.muted} wrapMode="word">
                    {t(lang(), spec.noteKey)}
                  </text>
                )
              }
            </For>
          </box>
          <box height={1} flexShrink={0} />
        </Show>

        <Show when={step() === "downloading"}>
          <text fg={theme.text.base} wrapMode="none">
            {progressText()}
          </text>
          <box height={1} flexShrink={0} />
          <Show when={downloadNote()}>
            <text fg={downloadState() === "failed" ? theme.text.feedback.error.base : theme.text.feedback.warning.base} wrapMode="word">
              {downloadNote()}
            </text>
            <box height={1} flexShrink={0} />
          </Show>
        </Show>

        <Show when={step() === "learn"}>
          <box flexDirection="column" gap={1}>
            <text fg={theme.text.base} wrapMode="word">
              {t(lang(), "firstLaunch.learn.online.p1")}
            </text>
            <text fg={theme.text.base} wrapMode="word">
              {t(lang(), "firstLaunch.learn.online.p2")}
            </text>
            <box height={1} flexShrink={0} />
            <text fg={theme.text.base} wrapMode="word">
              {t(lang(), "firstLaunch.learn.local.p1")}
            </text>
            <text fg={theme.text.base} wrapMode="word">
              {t(lang(), "firstLaunch.learn.local.p2")}
            </text>
            <box height={1} flexShrink={0} />
            <text fg={theme.text.muted} wrapMode="word">
              {t(lang(), "firstLaunch.learn.choose")}
            </text>
          </box>
          <box height={1} flexShrink={0} />
        </Show>

        <box flexDirection="column">
          <For each={choices()}>
            {(choice, index) => (
              <box
                flexDirection="row"
                gap={1}
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={index() === selected() && !choice.disabled ? theme.background.action.primary.focused : undefined}
                onMouseOver={() => {
                  if (!choice.disabled) setSelected(index())
                }}
                onMouseUp={() => {
                  if (!choice.disabled) choice.run()
                }}
              >
                <text
                  fg={choice.disabled ? theme.text.muted : index() === selected() ? theme.text.action.primary.focused : theme.text.base}
                  wrapMode="none"
                  flexGrow={1}
                >
                  {index() === selected() && !choice.disabled ? "›" : " "} {choice.label}
                </text>
                <Show when={choice.hint}>
                  <text fg={choice.hintColor ?? theme.text.muted} wrapMode="none">
                    {choice.hint}
                  </text>
                </Show>
              </box>
            )}
          </For>
        </box>

        <Show when={dimensions().height >= 20 && (config.animations ?? true)}>
          <box height={2} flexShrink={0} />
          <text fg={theme.text.muted}>{t(lang(), "onboarding.navHint")}</text>
        </Show>
      </box>
    </box>
  )
}