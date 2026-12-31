import { RGBA, TextAttributes } from "@opentui/core"
import { createMemo, For, Match, Show, Switch, type JSX } from "solid-js"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useTheme, useThemes } from "../context/theme"
import { tint } from "../theme/color"
import { brand, logo } from "../logo"

type Run = { text: string; fg: RGBA; bg?: RGBA }

/**
 * Flatten a logo row into style runs. Consecutive cells with the same style
 * share one span, so a row is a handful of renderables instead of one per
 * character.
 */
function runs(line: string, fg: RGBA, shadow: RGBA): Run[] {
  const output: Run[] = []
  const push = (text: string, fg: RGBA, bg?: RGBA) => {
    const last = output.at(-1)
    const sameBackground = last?.bg === undefined ? bg === undefined : bg !== undefined && last.bg.equals(bg)
    if (last && last.fg.equals(fg) && sameBackground) {
      last.text += text
      return
    }
    output.push({ text, fg, bg })
  }
  for (const char of line) {
    if (char === "_") push(" ", fg, shadow)
    else if (char === "^") push("▀", fg, shadow)
    else if (char === "~") push("▀", shadow)
    else if (char === ",") push("▄", shadow)
    else push(char, fg)
  }
  return output
}

export function Logo() {
  const theme = useTheme()
  const themes = useThemes()
  const dimensions = useTerminalDimensions()
  // EVO stays brand orange in every theme.
  const evoColor = () => RGBA.fromHex(themes.mode() === "light" ? brand.evo.light : brand.evo.dark)

  const Line = (props: { line: string; fg: RGBA; bold?: boolean }): JSX.Element => {
    const styled = createMemo(() => runs(props.line, props.fg, tint(theme.background.base, props.fg, 0.25)))
    return (
      <text attributes={props.bold ? TextAttributes.BOLD : undefined}>
        <For each={styled()}>
          {(run) => <span style={{ fg: run.fg, bg: run.bg }}>{run.text}</span>}
        </For>
      </text>
    )
  }

  return (
    <Show when={dimensions().height >= 12} fallback={null}>
      <box>
        <Switch>
          <Match when={dimensions().width < 24}>
            <text attributes={TextAttributes.BOLD}>
              <span style={{ fg: evoColor() }}>EVO</span>
            </text>
          </Match>
          <Match when={true}>
            <For each={logo.left}>
              {(line) => (
                <box flexDirection="row">
                  <Line line={line} fg={evoColor()} bold />
                </box>
              )}
            </For>
          </Match>
        </Switch>
      </box>
    </Show>
  )
}
