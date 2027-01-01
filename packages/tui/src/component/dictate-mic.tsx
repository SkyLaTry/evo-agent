import { createSignal, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { useConfig } from "../config"
import { useDictate } from "../context/dictate"
import { t } from "../i18n"
import { onAnimationTick } from "@opentui/solid"
import { RGBA } from "@opentui/core"
import { Spinner } from "./spinner"

function mix(a: RGBA, b: RGBA, u: number) {
  const [ar, ag, ab] = a.toInts()
  const [br, bg, bb] = b.toInts()
  const clamped = Math.max(0, Math.min(1, u))
  return RGBA.fromInts(
    Math.round(ar + (br - ar) * clamped),
    Math.round(ag + (bg - ag) * clamped),
    Math.round(ab + (bb - ab) * clamped),
  )
}

/**
 * The composer's one-time dictation button. The glyph carries the state —
 * 🎤 idle, a pulsing red ● while recording, a spinner while transcribing —
 * because emoji ignore foreground colour, so a recoloured 🎤 reads as no
 * change at all. Muted brackets frame the button and light up on hover;
 * the colour follows the state.
 */
export function DictateMic(props: { disabled?: boolean }) {
  const theme = useTheme()
  const config = useConfig().data
  const dictate = useDictate()
  const lang = () => config.language
  const [hovered, setHovered] = createSignal(false)
  const [pulse, setPulse] = createSignal(0)

  const recording = () => dictate.phase() === "recording"
  const transcribing = () => dictate.phase() === "transcribing"
  const interactive = () => !props.disabled

  // A slow brightness breathing on the record dot while it records, gated
  // by the animations setting exactly like the Spinner's tick.
  onAnimationTick(
    () => ((config.animations ?? true) && recording() ? 100 : undefined),
    (_delta, ticks) => setPulse((value) => value + ticks),
  )

  const glyphColor = (): RGBA => {
    if (recording()) {
      const breath = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(pulse() * 0.35))
      return mix(theme.background.base, theme.text.feedback.error.base, breath)
    }
    if (transcribing()) return theme.text.base
    return interactive() && hovered() ? theme.text.base : theme.text.muted
  }
  const bracketColor = (): RGBA => {
    if (recording()) return theme.text.feedback.error.base
    if (interactive() && hovered()) return theme.text.base
    return theme.text.muted
  }
  const title = () =>
    recording()
      ? t(lang(), "dictate.recording")
      : transcribing()
        ? t(lang(), "dictate.transcribing")
        : t(lang(), "dictate.title")

  return (
    <box
      flexShrink={0}
      flexDirection="row"
      gap={0}
      onMouseOver={() => {
        if (interactive()) setHovered(true)
      }}
      onMouseOut={() => setHovered(false)}
      onMouseUp={(event) => {
        if (event.button !== 0 || !interactive()) return
        event.stopPropagation()
        void dictate.toggle()
      }}
      title={title()}
    >
      <text fg={bracketColor()} wrapMode="none">
        [
      </text>
      <Show
        when={transcribing()}
        fallback={<text fg={glyphColor()} wrapMode="none">{recording() ? "●" : "🎤"}</text>}
      >
        <Spinner color={glyphColor()} />
      </Show>
      <text fg={bracketColor()} wrapMode="none">
        ]
      </text>
    </box>
  )
}