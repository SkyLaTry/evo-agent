import type { ModelInfo, ProviderInfo } from "@opencode/client"
import { For, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { modelPreferenceKey } from "../model-preference"
import { formatContextWindow } from "../util/model"

export function prioritizeFavorites<T extends { value: { providerID: string; modelID: string } }>(
  options: T[],
  favorites: Set<string>,
) {
  return options.toSorted(
    (a, b) => Number(favorites.has(modelPreferenceKey(b.value))) - Number(favorites.has(modelPreferenceKey(a.value))),
  )
}

// The server owns model order (`Model.available()`: preferred free models first when signed out, newest first
// otherwise). This only applies the picker's grouping and keeps the server's order for everything else.
export function sortModelOptions<
  T extends {
    providerID?: string
    providerName?: string
    free?: boolean
  },
>(options: T[], grouped = true) {
  return options.toSorted((a, b) => {
    const provider = grouped
      ? Number(b.providerID === "opencode-go") - Number(a.providerID === "opencode-go") ||
        Number(b.providerID === "opencode") - Number(a.providerID === "opencode")
      : 0
    if (provider !== 0) return provider

    const name = grouped ? (a.providerName ?? "").localeCompare(b.providerName ?? "") : 0
    if (name !== 0) return name

    return Number(b.free === true) - Number(a.free === true)
  })
}

export function isFreeModel(model: { cost: ReadonlyArray<{ input: number }> }) {
  return model.cost.length > 0 && model.cost.every((cost) => cost.input === 0)
}

export type ModelAccess = "local" | "free" | "paid"

const LOCAL_PROVIDER_IDS = new Set([
  "lmstudio",
  "ollama",
  "llamacpp",
  "llama.cpp",
  "vllm",
  "localai",
  "yodia-smart-router",
])

/** A provider is local when it is a known local runtime or points at a loopback host. */
export function isLocalProvider(provider?: Pick<ProviderInfo, "id"> & { settings?: Record<string, unknown> }): boolean {
  if (!provider) return false
  if (LOCAL_PROVIDER_IDS.has(provider.id)) return true
  const baseURL = provider.settings?.baseURL
  if (typeof baseURL !== "string" || !URL.canParse(baseURL)) return false
  const host = new URL(baseURL).hostname
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]"
}

/** How a model is reached: a local server, a free online model, or a paid online model. */
export function modelAccess(
  provider: (Pick<ProviderInfo, "id"> & { settings?: Record<string, unknown> }) | undefined,
  model: Pick<ModelInfo, "cost">,
): ModelAccess {
  if (isLocalProvider(provider)) return "local"
  return isFreeModel(model) ? "free" : "paid"
}

/** A colored dot for how a model is reached: local, free online, or paid online. */
export function ModelAccessDot(props: { access: ModelAccess }) {
  const theme = useTheme().surface("dialog")
  const color = () =>
    props.access === "local"
      ? theme.text.feedback.info.base
      : props.access === "free"
        ? theme.text.feedback.success.base
        : theme.text.feedback.warning.base
  return <span style={{ fg: color() }}>●</span>
}

/** The favorite marker. A styled span keeps its color on the highlighted row, where plain trailing text turns secondary. */
export function FavoriteMarker() {
  const theme = useTheme().surface("dialog")
  return <span style={{ fg: theme.text.formfield.selected }}>*</span>
}

/**
 * Price, input modalities, context window and reasoning support for the selected model, after what its usage limits
 * leave when `usage` says so.
 */
export function ModelDetail(props: {
  model: ModelInfo
  price?: boolean
  usage?: { readonly text: string; readonly danger?: boolean }
}) {
  const theme = useTheme().surface("dialog")
  const price = () => {
    if (isFreeModel(props.model)) return "Free"
    const cost = props.model.cost[0]
    if (!cost) return ""
    return `$${dollars(cost.input)}/$${dollars(cost.output)}`
  }
  const facts = () =>
    [
      props.model.capabilities.input.map(modality).join(", "),
      formatContextWindow(props.model.limit?.context) ?? "",
      ...(props.model.variants.length > 0 ? ["Reasoning"] : []),
    ].filter(Boolean)
  const list = (items: string[]) => (
    <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
      <For each={items}>
        {(fact, index) => (
          <>
            {index() > 0 && <span style={{ fg: theme.hue.neutral[400] }}> · </span>}
            {fact}
          </>
        )}
      </For>
    </text>
  )
  return (
    <Show
      when={props.usage}
      fallback={
        <box flexDirection="row" justifyContent={props.price === false ? "flex-start" : "space-between"} gap={2}>
          <Show when={props.price !== false}>
            <text fg={theme.text.muted} wrapMode="none">
              {price()}
            </text>
          </Show>
          {list(facts())}
        </box>
      }
    >
      {(usage) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={usage().danger ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none">
            {usage().text}
          </text>
          {list([...(price() && price() !== "Free" ? [`${price()} per 1M`] : [price()]), ...facts()].filter(Boolean))}
        </box>
      )}
    </Show>
  )
}

function dollars(value: number) {
  return String(Number(value.toFixed(2)))
}

function modality(value: string) {
  if (value === "pdf") return "PDF"
  return value.charAt(0).toUpperCase() + value.slice(1)
}
