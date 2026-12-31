import { createSignal, Match, onMount, Switch } from "solid-js"
import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { listVoices, speak, type VoiceOption } from "../voice"
import { Spinner } from "./spinner"
import { t } from "../i18n"

/** Voice output, the provider, and the provider's actual voice list. */
export function DialogVoice(props: { list?: typeof listVoices; preview?: typeof speak }) {
  const config = useConfig()
  const lang = () => config.data.language
  const dialog = useDialog()
  const toast = useToast()
  const list = props.list ?? listVoices
  const speakPreview = props.preview ?? speak
  const voice = () => config.data.voice
  const current = () =>
    voice().provider === "elevenlabs"
      ? voice().elevenlabs.voice_id
      : voice().provider === "voicebox"
        ? voice().voicebox.profile || "default"
        : voice().edge.voice
  const save = (mutate: Parameters<typeof config.update>[0]) => void config.update(mutate).catch(toast.error)
  const setVoice = (option: VoiceOption, close = true) => {
    save((draft) => {
      draft.voice = { ...draft.voice }
      if (draft.voice.provider === "elevenlabs")
        draft.voice.elevenlabs = { ...draft.voice.elevenlabs, voice_id: option.id }
      else if (draft.voice.provider === "voicebox")
        draft.voice.voicebox = { ...draft.voice.voicebox, profile: option.id }
      else draft.voice.edge = { ...draft.voice.edge, voice: option.id }
    })
    if (close) dialog.clear()
  }
  // Space in the picker: keep the voice, stay in the list, and hear it right away.
  const previewVoice = (option: VoiceOption) => {
    setVoice(option, false)
    const voice = voiceNow(option)
    void speakPreview(t(lang(), "voice.sample", { name: option.name }), { ...config.data, voice }).catch((error) =>
      toast.show({
        variant: "error",
        title: t(lang(), "voice.failed"),
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }
  const voiceNow = (option: VoiceOption): ReturnType<typeof voice> => {
    const currentVoice = voice()
    if (currentVoice.provider === "elevenlabs")
      return { ...currentVoice, elevenlabs: { ...currentVoice.elevenlabs, voice_id: option.id } }
    if (currentVoice.provider === "voicebox")
      return { ...currentVoice, voicebox: { ...currentVoice.voicebox, profile: option.id } }
    return { ...currentVoice, edge: { ...currentVoice.edge, voice: option.id } }
  }
  const pickVoice = () => {
    dialog.replace(() => (
      <VoicePicker list={list} voice={voice()} current={current()} onPick={setVoice} onPreview={previewVoice} />
    ))
  }
  const pickProvider = () => {
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "voice.providerTitle")}
        current={voice().provider}
        options={[
          { title: "Edge TTS", value: "edge" as const, footer: t(lang(), "voice.providerEdgeFooter") },
          { title: "ElevenLabs", value: "elevenlabs" as const, footer: t(lang(), "voice.providerElevenFooter") },
          { title: "Voicebox", value: "voicebox" as const, footer: t(lang(), "voice.providerVoiceboxFooter") },
        ]}
        onSelect={(option) => {
          save((draft) => {
            draft.voice = { ...draft.voice, provider: option.value }
          })
          dialog.clear()
        }}
      />
    ))
  }

  return (
    <DialogSelect
      title={t(lang(), "voice.title")}
      options={[
        { title: t(lang(), "voice.output"), value: "enabled" as const, footer: voice().enabled ? t(lang(), "call.on") : t(lang(), "call.off") },
        { title: t(lang(), "voice.mode"), value: "mode" as const, footer: voice().mode ?? "full" },
        { title: t(lang(), "voice.provider"), value: "provider" as const, footer: voice().provider },
        { title: t(lang(), "voice.title"), value: "voice" as const, footer: current() },
        { title: t(lang(), "voice.test"), value: "test" as const, footer: t(lang(), "voice.testFooter") },
      ]}
      onSelect={(option) => {
        if (option.value === "enabled")
          return save((draft) => {
            draft.voice = { ...draft.voice, enabled: !draft.voice?.enabled }
          })
        if (option.value === "provider") return pickProvider()
        if (option.value === "mode")
          return save((draft) => {
            draft.voice = { ...draft.voice, mode: draft.voice?.mode === "short" ? "full" : "short" }
          })
        if (option.value === "voice") return pickVoice()
        void speakPreview(t(lang(), "voice.sampleShort"), config.data).catch((error) =>
          toast.show({
            variant: "error",
            title: t(lang(), "voice.failed"),
            message: error instanceof Error ? error.message : String(error),
          }),
        )
      }}
    />
  )
}

function VoicePicker(props: {
  list: typeof listVoices
  voice: ReturnType<typeof useConfig>["data"]["voice"]
  current: string
  onPick: (option: VoiceOption) => void
  onPreview: (option: VoiceOption) => void
}) {
  const theme = useTheme().surface("dialog")
  const voiceConfig = useConfig()
  const lang = () => voiceConfig.data.language
  const [state, setState] = createSignal<
    { type: "loading" } | { type: "items"; items: VoiceOption[] } | { type: "error"; message: string }
  >({ type: "loading" })
  const [current, setCurrent] = createSignal(props.current)
  onMount(() => {
    void props
      .list(props.voice)
      .then((items) => setState({ type: "items", items }))
      .catch((error) =>
        setState({ type: "error", message: error instanceof Error ? error.message : String(error) }),
      )
  })
  return (
    <Switch>
      <Match when={state().type === "loading"}>
        <DialogLayout header={<DialogHeader title={t(lang(), "voice.voices")} />}>
          <Spinner color={theme.text.muted}>{t(lang(), "voice.loading")}</Spinner>
        </DialogLayout>
      </Match>
      <Match when={state().type === "error"}>
        <DialogLayout header={<DialogHeader title={t(lang(), "voice.voices")} />}>
          <text fg={theme.text.feedback.error.base}>
            {(state() as { type: "error"; message: string }).message}
          </text>
        </DialogLayout>
      </Match>
      <Match when={state().type === "items"}>
        <DialogSelect
          title={t(lang(), "voice.voices")}
          searchInTitle
          titlePlaceholder={t(lang(), "voice.search")}
          footerHints={[
            { title: t(lang(), "voice.hintMove"), label: "↑↓", side: "left" as const, group: "secondary" as const },
            { title: t(lang(), "voice.hintSelect"), label: "enter", side: "left" as const, group: "secondary" as const },
            { title: t(lang(), "voice.hintClose"), label: "esc", side: "left" as const, group: "secondary" as const },
          ]}
          actions={[
            {
              command: "dialog.voice.preview",
              title: t(lang(), "voice.preview"),
              bind: "space",
              onTrigger: (option) => {
                setCurrent(option.value.id)
                props.onPreview(option.value)
              },
            },
          ]}
          options={((state() as { type: "items"; items: VoiceOption[] }).items ?? []).map((item) => ({
            title: item.name,
            value: item,
            footer: item.id === current() ? t(lang(), "call.current") : (item.detail ?? item.id),
            // Search by name, id, detail, language and provider, so "german"
            // finds de-* Edge voices and "elevenlabs" matches by provider.
            searchText: [item.name, item.id, item.detail, item.language, item.provider]
              .filter(Boolean)
              .join(" "),
            onSelect: () => props.onPick(item),
          }))}
          emptyView={
            <box paddingLeft={2} paddingRight={2}>
              <text fg={theme.text.muted}>{t(lang(), "voice.none")}</text>
            </box>
          }
        />
      </Match>
    </Switch>
  )
}
