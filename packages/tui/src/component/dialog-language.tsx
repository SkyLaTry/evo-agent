import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { t } from "../i18n"

export type AppLanguageCode = "en" | "ger"

const LANGUAGES: { value: AppLanguageCode; title: string; footer: string }[] = [
  { value: "en", title: "EN — English", footer: "App language: English" },
  { value: "ger", title: "GER — German", footer: "App language: German" },
]

const GERMAN_EDGE_VOICE = "de-DE-KatjaNeural"
const ENGLISH_EDGE_VOICE = "en-US-AriaNeural"

/**
 * Switch the app language and the per-language TTS setup with it (YODIA-style).
 * Snapshots the current voice setup into the old language's memory, then
 * restores (or seeds, on first visit) the target language's setup. Shared
 * fields (api key, model, volume, speed, mode) are untouched.
 */
export function setAppLanguage(
  config: ReturnType<typeof useConfig>,
  target: AppLanguageCode,
): Promise<unknown> {
  if (target === config.data.language) return Promise.resolve()
  return config
    .update((draft) => {
      const from = (draft.language ?? "en") as AppLanguageCode
      const voice = draft.voice
      if (voice) {
        voice.by_language = { ...(voice.by_language ?? {}) }
        voice.by_language[from] = {
          provider: voice.provider ?? "edge",
          edge_voice: voice.edge?.voice ?? ENGLISH_EDGE_VOICE,
          elevenlabs_voice_id: voice.elevenlabs?.voice_id ?? "21m00Tcm4TlvDq8ikWAM",
          voicebox_profile: voice.voicebox?.profile ?? "",
        }
      }
      const memory = voice?.by_language?.[target]
      if (voice && memory) {
        voice.provider = memory.provider
        if (voice.edge) voice.edge.voice = memory.edge_voice
        if (voice.elevenlabs) voice.elevenlabs.voice_id = memory.elevenlabs_voice_id
        if (voice.voicebox) voice.voicebox.profile = memory.voicebox_profile
      } else if (voice) {
        voice.provider = "edge"
        if (voice.edge) voice.edge.voice = target === "ger" ? GERMAN_EDGE_VOICE : ENGLISH_EDGE_VOICE
        // Keep the engine on first visit; clear foreign voice ids so a voice
        // chosen for another language is not spoken here.
        if (voice.elevenlabs) voice.elevenlabs.voice_id = "21m00Tcm4TlvDq8ikWAM"
        if (voice.voicebox) voice.voicebox.profile = ""
      }
      draft.language = target
    })
}

/** App language, shown as EN or GER. Switching restores the per-language TTS setup (YODIA-style). */
export function DialogLanguage() {
  const config = useConfig()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const current = () => config.data.language

  const setLanguage = (target: AppLanguageCode) => {
    void setAppLanguage(config, target).catch((error) =>
      toast.show({
        variant: "error",
        title: t(config.data.language, "language.failed"),
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }

  return (
    <DialogSelect
      title={t(config.data.language, "language.title")}
      current={current()}
      options={LANGUAGES.map((entry) => ({
        title: entry.title,
        value: entry.value,
        footer:
          entry.value === current()
            ? t(config.data.language, "language.current")
            : t(config.data.language, entry.value === "ger" ? "language.germanFooter" : "language.englishFooter"),
        onSelect: () => setLanguage(entry.value),
      }))}
      emptyView={
        <box paddingLeft={2} paddingRight={2}>
          <text fg={theme.text.muted}>{t(config.data.language, "language.none")}</text>
        </box>
      }
    />
  )
}
