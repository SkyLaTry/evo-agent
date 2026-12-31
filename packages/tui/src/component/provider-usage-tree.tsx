import { For, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { stringWidth } from "../util/string-width"
import { formatDollars } from "../util/usage-limits"
import type { ProviderUsageRow } from "../util/provider-usage"

/**
 * The provider usage tree, Yodia-ChatUsageQuickMenu shaped: one row per
 * provider with recorded local usage — name, share bar, tokens, spend, model
 * count — ordered cost-first. Used big by /usage and compact by the footer
 * popover, so both surfaces read the same.
 */
export function ProviderUsageTree(props: {
  rows: readonly ProviderUsageRow[]
  name: (providerID: string) => string | undefined
  /** Share bar width in cells; 0 hides the bar (popover-compact view). */
  bar?: number
}) {
  const theme = useTheme()
  const max = Math.max(1, ...props.rows.map((row) => row.inputTokens + row.outputTokens))
  const bar = () => props.bar ?? 0
  const nameWidth = () =>
    Math.min(24, Math.max(8, ...props.rows.map((row) => stringWidth(props.name(row.providerID) ?? row.providerID))))
  return (
    <Show when={props.rows.length > 0} fallback={
      <text fg={theme.text.muted} wrapMode="word">
        No provider usage recorded yet — /connect a provider and send a message.
      </text>
    }>
      <For each={props.rows}>
        {(row) => {
          const tokens = row.inputTokens + row.outputTokens
          const share = bar() > 0 ? Math.round((tokens / max) * bar()) : 0
          return (
            <box flexDirection="row" gap={1}>
              <text fg={theme.text.base} wrapMode="none" flexShrink={0} width={nameWidth()}>
                {props.name(row.providerID) ?? row.providerID}
              </text>
              <Show when={bar() > 0}>
                <text fg={theme.text.feedback.warning.base} wrapMode="none" flexShrink={0}>
                  {"█".repeat(share)}
                  {"░".repeat(bar() - share)}
                </text>
              </Show>
              <text fg={theme.text.muted} wrapMode="none" flexShrink={1} truncate>
                {tokens.toLocaleString()} tokens · {formatDollars(row.costUsd)} · {row.models.length}{" "}
                {row.models.length === 1 ? "model" : "models"}
              </text>
            </box>
          )
        }}
      </For>
    </Show>
  )
}