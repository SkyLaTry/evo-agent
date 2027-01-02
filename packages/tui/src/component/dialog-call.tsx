import { createSignal, For, onMount, Show } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { useCall } from "../context/call"
import { useClipboard } from "../context/clipboard"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { DialogPrompt } from "../ui/dialog-prompt"
import { useToast } from "../ui/toast"
import { t } from "../i18n"
import { DialogVoice } from "./dialog-voice"
import { Spinner } from "./spinner"
import {
  defaultModelFile,
  defaultModelPath,
  discoverMicrophones,
  downloadWhisperModel,
  evaluateDictationReadiness,
  normalizeWakeword,
  type Microphone,
  type Readiness,
} from "../call/engine"
import {
  detectPackageManager,
  installPlan,
  openTerminalWith,
  runInstallCommand,
  sourceBuildPlan,
  toolchainAvailable,
  type InstallPlan,
  type PackageManager,
} from "../call/deps"

type CallDraft = ReturnType<typeof useConfig>["data"]["call"]

function saveCall(config: ReturnType<typeof useConfig>, mutate: (draft: CallDraft) => void) {
  return config.update((draft) => {
    const next: CallDraft = { wakeword: "", microphone: "", persist: false, model: "", ...draft.call }
    mutate(next)
    draft.call = next
  })
}

function voiceLabel(config: ReturnType<typeof useConfig>) {
  const lang = () => config.data.language
  const voice = config.data.voice
  const name =
    voice.provider === "elevenlabs"
      ? voice.elevenlabs.voice_id
      : voice.provider === "voicebox"
        ? voice.voicebox.profile || "default"
        : voice.edge.voice
  return `${voice.enabled ? t(lang(), "call.on") : t(lang(), "call.off")} · ${voice.provider} · ${name}`
}

const hasTool = (name: string) => Bun.which(name) !== null

type DialogApis = {
  config: ReturnType<typeof useConfig>
  dialog: ReturnType<typeof useDialog>
  toast: ReturnType<typeof useToast>
}

function openWakewordEditor({ config, dialog, toast }: DialogApis) {
  const lang = () => config.data.language
  dialog.replace(() => (
    <DialogPrompt
      title={t(lang(), "call.wakeword")}
      placeholder={t(lang(), "call.wakewordPlaceholder")}
      value={config.data.call.wakeword}
      onConfirm={(value) => {
        const wakeword = normalizeWakeword(value)
        if (!wakeword) {
          toast.show({ variant: "error", title: t(lang(), "call.title"), message: t(lang(), "call.wakewordEmpty") })
          return
        }
        void saveCall(config, (draft) => {
          draft.wakeword = wakeword
        })
          .then(() => dialog.replace(() => <DialogCall />))
          .catch(toast.error)
      }}
    />
  ))
}

function openMicrophonePicker({ config, dialog, toast }: DialogApis) {
  dialog.replace(() => <MicrophonePicker current={config.data.call.microphone} onPicked={() => dialog.replace(() => <DialogCall />)} onError={toast.error} />)
}

export function DialogCall() {
  const config = useConfig()
  const call = useCall()
  const dialog = useDialog()
  const toast = useToast()
  const apis: DialogApis = { config, dialog, toast }
  const lang = () => config.data.language
  const callConfig = () => config.data.call
  const phaseLabel = () => {
    switch (call.phase()) {
      case "listening":
        return t(lang(), "call.listening", { word: callConfig().wakeword })
      case "recording":
        return t(lang(), "call.recording")
      case "transcribing":
        return t(lang(), "call.transcribing")
      case "waiting":
        return t(lang(), "call.autoSending")
      default:
        return call.active() ? call.phase() : t(lang(), "call.off")
    }
  }

  return (
    <DialogSelect
      title={t(lang(), "call.title")}
      options={[
        { title: t(lang(), "call.microphone"), value: "microphone" as const, footer: callConfig().microphone || t(lang(), "call.systemDefault") },
        { title: t(lang(), "call.wakeword"), value: "wakeword" as const, footer: callConfig().wakeword || t(lang(), "call.wakewordNotSet") },
        { title: t(lang(), "call.tts"), value: "tts" as const, footer: voiceLabel(config) },
        { title: t(lang(), "call.changeVoice"), value: "voice" as const, footer: t(lang(), "call.voicePickerFooter") },
        { title: t(lang(), "call.statusCheck"), value: "status" as const, footer: t(lang(), "call.statusFooter") },
        { title: t(lang(), "call.persist"), value: "persist" as const, footer: callConfig().persist ? t(lang(), "call.persistOn") : t(lang(), "call.persistOff") },
        {
          title: call.active() ? t(lang(), "call.stop") : t(lang(), "call.start"),
          value: "start" as const,
          footer: phaseLabel(),
        },
      ]}
      onSelect={(option) => {
        if (option.value === "microphone") return openMicrophonePicker(apis)
        if (option.value === "wakeword") return openWakewordEditor(apis)
        if (option.value === "tts")
          return void config
            .update((draft) => {
              draft.voice = { ...draft.voice, enabled: !draft.voice?.enabled }
            })
            .catch(toast.error)
        if (option.value === "voice") return dialog.replace(() => <DialogVoice />)
        if (option.value === "status") return dialog.replace(() => <CallStatus />)
        if (option.value === "persist")
          return void saveCall(config, (draft) => {
            draft.persist = !draft.persist
          }).catch(toast.error)
        if (option.value === "start") {
          if (call.active()) {
            call.stop()
            toast.show({ variant: "success", title: t(lang(), "call.title"), message: t(lang(), "call.stopped") })
            return dialog.replace(() => <DialogCall />)
          }
          void call.start().then(() => dialog.replace(() => <DialogCall />))
          return
        }
      }}
    />
  )
}

function MicrophonePicker(props: { current: string; onPicked: () => void; onError: (error: unknown) => void }) {
  const config = useConfig()
  const lang = () => config.data.language
  const theme = useTheme().surface("dialog")
  const [state, setState] = createSignal<{ type: "loading" } | { type: "items"; items: Microphone[] } | { type: "error"; message: string }>({
    type: "loading",
  })
  onMount(() => {
    void discoverMicrophones(process.platform)
      .then((items) => setState({ type: "items", items }))
      .catch((error) => setState({ type: "error", message: error instanceof Error ? error.message : String(error) }))
  })
  const pick = (id: string) => {
    void saveCall(config, (draft) => {
      draft.microphone = id
    })
      .then(props.onPicked)
      .catch(props.onError)
  }
  return (
    <DialogLayout header={<DialogHeader title={t(lang(), "call.microphone")} />}>
      <Show when={state().type === "loading"}>
        <Spinner color={theme.text.muted}>{t(lang(), "call.searchingMics")}</Spinner>
      </Show>
      <Show when={state().type === "error"}>
        <text fg={theme.text.feedback.error.base}>{(state() as { type: "error"; message: string }).message}</text>
      </Show>
      <Show when={state().type === "items"}>
        <DialogSelect
          title={t(lang(), "call.microphone")}
          options={[
            { title: t(lang(), "call.systemDefaultTitle"), value: "", footer: props.current === "" ? t(lang(), "call.current") : undefined },
            ...((state() as { type: "items"; items: Microphone[] }).items).map((device) => ({
              title: device.name,
              value: device.id,
              footer: device.id === props.current ? t(lang(), "call.current") : undefined,
            })),
          ]}
          onSelect={(option) => pick(option.value)}
          emptyView={
            <box paddingLeft={2} paddingRight={2}>
              <text fg={theme.text.muted}>
                {t(lang(), "call.noMics")}
              </text>
            </box>
          }
        />
      </Show>
    </DialogLayout>
  )
}

/** One clickable fix for a failing check; undefined when nothing can be fixed by click. */
type CallAction = { label: string; note?: string; run: () => void }

export function CallStatus(props: { dictation?: boolean }) {
  const config = useConfig()
  const call = useCall()
  const dialog = useDialog()
  const toast = useToast()
  const clipboard = useClipboard()
  const theme = useTheme().surface("dialog")
  const apis: DialogApis = { config, dialog, toast }
  const lang = () => config.data.language
  const [readiness, setReadiness] = createSignal<Readiness | undefined>()
  const [manager, setManager] = createSignal<PackageManager | undefined>()
  const [busy, setBusy] = createSignal<string | undefined>()
  const modelPath = () => config.data.call.model || defaultModelPath(config.data.language)
  const check = async (): Promise<Readiness> => {
    if (!props.dictation) return call.check()
    const [ffmpeg, whisper] = await Promise.all([Bun.which("ffmpeg"), Bun.which("whisper-cli")])
    return evaluateDictationReadiness({
      ffmpeg: ffmpeg !== null,
      whisper: whisper !== null,
      modelExists: await Bun.file(modelPath()).exists(),
      modelPath: modelPath(),
    })
  }
  onMount(() => {
    void check().then(setReadiness)
    void Bun.file("/etc/os-release")
      .text()
      .catch(() => "")
      .then((text) => setManager(detectPackageManager(process.platform, text, hasTool)))
  })
  const recheck = () => void check().then(setReadiness)

  const execute = async (label: string, plan: InstallPlan | undefined) => {
    if (busy()) return
    if (!plan) {
      toast.show({ variant: "warning", title: label, message: t(lang(), "call.noPackagedInstall") })
      return
    }
    if (plan.privileged) {
      if (openTerminalWith(plan.command)) {
        toast.show({
          variant: "info",
          title: label,
          message: t(lang(), "call.terminalOpened"),
        })
        return
      }
      await clipboard.write(plan.command)
      toast.show({ variant: "info", title: label, message: t(lang(), "call.copiedSudo") })
      return
    }
    setBusy(label)
    toast.show({ variant: "info", title: label, message: plan.note ?? t(lang(), "call.installing") })
    const ok = await runInstallCommand(plan.command, () => {})
    setBusy(undefined)
    if (ok) {
      toast.show({ variant: "success", title: label, message: t(lang(), "call.installed") })
      recheck()
      return
    }
    toast.show({ variant: "error", title: label, message: t(lang(), "call.installFailed") })
  }

  const actionFor = (check: { id: string; ok: boolean }): CallAction | undefined => {
    if (check.ok) return undefined
    switch (check.id) {
      case "ffmpeg": {
        const pm = manager()
        const plan = pm ? installPlan(pm, "ffmpeg") : undefined
        return {
          label: pm ? t(lang(), "call.installFfmpegPm", { pm: pm.label }) : t(lang(), "call.installFfmpeg"),
          note: plan?.note,
          run: () => void execute("ffmpeg", plan),
        }
      }
      case "whisper": {
        const pm = manager()
        const plan = pm ? installPlan(pm, "whisper") : undefined
        const build = sourceBuildPlan(toolchainAvailable(hasTool))
        return {
          label: pm ? t(lang(), "call.installWhisperPm", { pm: pm.label }) : build ? t(lang(), "call.buildWhisper") : t(lang(), "call.installWhisper"),
          note: plan?.note ?? build?.note,
          run: () => void execute("whisper.cpp", plan ?? build),
        }
      }
      case "model":
        return {
          label: busy() === "model" ? t(lang(), "call.downloadingModel") : t(lang(), "call.downloadModel"),
          run: () => {
            if (busy()) return
            setBusy("model")
            void downloadWhisperModel(modelPath(), defaultModelFile(config.data.language))
              .then(() => {
                toast.show({ variant: "success", title: t(lang(), "call.title"), message: t(lang(), "call.modelDownloaded") })
                recheck()
              })
              .catch((error) => toast.show({ variant: "error", title: t(lang(), "call.modelDownloadFailed"), message: error instanceof Error ? error.message : String(error) }))
              .finally(() => setBusy(undefined))
          },
        }
      case "wakeword":
        return { label: t(lang(), "call.setWakeword"), run: () => openWakewordEditor(apis) }
      case "microphone":
        return { label: t(lang(), "call.chooseMic"), run: () => openMicrophonePicker(apis) }
      default:
        return undefined
    }
  }

  return (
    <DialogLayout header={<DialogHeader title={props.dictation ? t(lang(), "call.dictationSetup") : t(lang(), "call.callStatus")} />}>
      <Show when={readiness() === undefined}>
        <Spinner color={theme.text.muted}>{t(lang(), "call.checking")}</Spinner>
      </Show>
      <Show when={readiness()}>
        {(result) => (
          <box flexDirection="column" gap={0}>
            <For each={result().checks}>
              {(check) => {
                const action = actionFor(check)
                return (
                  <box flexDirection="column">
                    <text fg={check.ok ? theme.text.feedback.success.base : theme.text.feedback.error.base}>
                      {check.ok ? "✓" : "✗"} {check.label} — {check.detail}
                    </text>
                    <Show when={action}>
                      {(entry) => (
                        <box paddingLeft={2} onMouseUp={entry().run}>
                          <text fg={theme.text.base} attributes={TextAttributes.UNDERLINE}>
                            {busy() ? t(lang(), "call.working") : entry().label}
                          </text>
                        </box>
                      )}
                    </Show>
                  </box>
                )
              }}
            </For>
            <Show when={result().ready && !props.dictation}>
              <box paddingTop={1} onMouseUp={() => void call.start().then(() => dialog.clear())}>
                <text fg={theme.text.feedback.success.base} attributes={TextAttributes.UNDERLINE}>
                  {t(lang(), "call.start")}
                </text>
              </box>
            </Show>
            <Show when={result().ready && props.dictation}>
              <box paddingTop={1}>
                <text fg={theme.text.feedback.success.base}>{t(lang(), "call.dictationReady")}</text>
              </box>
            </Show>
            <Show when={!result().ready}>
              <box paddingTop={1}>
                <text fg={theme.text.muted}>
                  {t(lang(), "call.localNote")}
                </text>
                <text fg={theme.text.muted}>
                  {props.dictation
                    ? t(lang(), "call.dictationNote")
                    : t(lang(), "call.utteranceNote")}
                </text>
              </box>
            </Show>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}