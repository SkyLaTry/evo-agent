import { useKeyboard, useRenderer } from "@opentui/solid"
import { createSignal, onCleanup, Show } from "solid-js"
import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { Logo } from "./logo"
import { FadeInText } from "./fade-in-text"
import { ShimmerText } from "./shimmer-text"

/**
 * First-run welcome: the mark, then the wordmark, then the first steps.
 * Staged only when animations are on, so tests and reduced-motion terminals
 * get the whole screen at once.
 */
export function EvoxSplash(props: { onDone: () => void }) {
  const theme = useTheme()
  const config = useConfig().data
  const renderer = useRenderer()
  const [stage, setStage] = createSignal(config.animations === false ? 2 : 0)
  const done = () => props.onDone()
  useKeyboard((evt) => {
    if (evt.eventType === "release") return
    if (evt.ctrl || evt.meta || evt.option) return
    evt.preventDefault()
    evt.stopPropagation()
    done()
  })

  if (config.animations !== false) {
    const timers = [
      renderer.clock.setTimeout(() => setStage(1), 180),
      renderer.clock.setTimeout(() => setStage(2), 520),
    ]
    onCleanup(() => timers.forEach((timer) => renderer.clock.clearTimeout(timer)))
  }

  return (
    <box flexGrow={1} alignItems="center" justifyContent="center" onMouseUp={done}>
      <Logo />
      <box height={2} flexShrink={0} />
      <Show when={stage() >= 1}>
        <text fg={theme.border.base}>{"─".repeat(30)}</text>
        <box height={1} flexShrink={0} />
        <Show
          when={config.animations !== false}
          fallback={
            <text fg={theme.text.base}>
              <b>EVO</b>
            </text>
          }
        >
          <ShimmerText fg={theme.text.muted} shimmer={theme.text.base}>
            <b>EVO</b>
          </ShimmerText>
        </Show>
        <box height={1} flexShrink={0} />
        <FadeInText fg={theme.text.muted}>Agent harness · the Yodia engine</FadeInText>
      </Show>
      <Show when={stage() >= 2}>
        <box height={2} flexShrink={0} />
        <FadeInText fg={theme.text.base}>Press any key to begin</FadeInText>
        <box height={1} flexShrink={0} />
        <FadeInText fg={theme.text.muted}>
          /connect providers · /models models · /rlm persistent REPL
        </FadeInText>
        <FadeInText fg={theme.text.muted}>/help lists every command</FadeInText>
      </Show>
    </box>
  )
}
