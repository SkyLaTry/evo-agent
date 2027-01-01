import type { ModelInfo } from "@opencode/client"
import { useRenderer } from "@opentui/solid"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useLocal } from "../context/local"
import { DialogSelect } from "../ui/dialog-select"
import { DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { DialogIntegration } from "./dialog-integration"
import { DialogVariant } from "./dialog-variant"
import { DialogHfSearch } from "./dialog-hf-search"
import * as fuzzysort from "fuzzysort"
import { useConnected } from "./use-connected"
import { useData } from "../context/data"
import { modelPreferenceKey } from "../model-preference"
import { useLocation } from "../context/location"
import { useNewDesigns } from "../config"
import { DialogFreeModels } from "./dialog-model-free"
import {
  FavoriteMarker,
  isFreeModel,
  ModelAccessDot,
  modelAccess,
  prioritizeFavorites,
  sortModelOptions,
} from "./model-options"
import { Spinner } from "./spinner"
import { useSubagentModelAction } from "./model-subagent"
import { formatContextWindow } from "../util/model"
import { useConfig } from "../config"
import { t } from "../i18n"

const signInDefaults = new Map([["google-ai-plan", { modelID: "gemini-helium", variant: "high" }]])

/** After a sign-in: selects the provider's recommended model, or lists the models the integration just connected. */
export function openAfterSignIn(
  local: ReturnType<typeof useLocal>,
  dialog: ReturnType<typeof useDialog>,
  integrationID?: string,
) {
  const preset = integrationID ? signInDefaults.get(integrationID) : undefined
  const model = integrationID && preset ? { providerID: integrationID, modelID: preset.modelID } : undefined
  if (!preset || !model || !local.model.available(model)) {
    dialog.replace(() => <DialogModel integrationID={integrationID} />)
    return
  }
  local.model.set(model, { recent: true })
  if (local.model.variant.list().includes(preset.variant)) local.model.variant.set(preset.variant)
  dialog.clear()
}

export function DialogModel(props: { integrationID?: string; sessionID?: string }) {
  const local = useLocal()
  const dialog = useDialog()
  const newDesigns = useNewDesigns()
  const connected = useConnected()

  function select(providerID: string, modelID: string) {
    local.model.set({ providerID, modelID }, { recent: true })
    const list = local.model.variant.list()
    const cur = local.model.variant.current()
    if (cur && list.includes(cur)) {
      dialog.clear()
      return
    }
    if (list.length > 0) {
      dialog.replace(() => <DialogVariant />)
      return
    }
    dialog.clear()
  }

  function connect() {
    dialog.replace(() => (
      <DialogIntegration onConnected={(integrationID) => openAfterSignIn(local, dialog, integrationID)} />
    ))
  }

  // Hugging Face search replaces the picker; Back returns to it with its
  // props, a finished download closes the whole stack.
  function browseHf() {
    dialog.replace(() => (
      <DialogHfSearch
        onBack={() => dialog.replace(() => <DialogModel integrationID={props.integrationID} sessionID={props.sessionID} />)}
        onClose={() => dialog.clear()}
      />
    ))
  }

  return (
    <Show
      when={newDesigns() && !connected() && !props.integrationID}
      fallback={
        <DialogConnectedModels
          integrationID={props.integrationID}
          sessionID={props.sessionID}
          onSelect={select}
          onConnect={connect}
          onHfSearch={browseHf}
        />
      }
    >
      <DialogFreeModels sessionID={props.sessionID} onSelect={select} onConnect={connect} onHfSearch={browseHf} />
    </Show>
  )
}

function DialogConnectedModels(props: {
  // Lists only the models of this integration's providers, such as OpenCode's workspace and OpenCode Go.
  integrationID?: string
  sessionID?: string
  onSelect: (providerID: string, modelID: string) => void
  onConnect: () => void
  onHfSearch: () => void
}) {
  const local = useLocal()
  const newDesigns = useNewDesigns()
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const subagentAction = useSubagentModelAction({ sessionID: props.sessionID })
  const data = useData()
  const location = useLocation()
  const [query, setQuery] = createSignal("")
  // Under new designs, favoriting does not reorder the list until the dialog is reopened.
  const favoritesAtOpen = [...local.model.favorite()]
  const favoritePriority = new Set(favoritesAtOpen.map(modelPreferenceKey))
  const isFavorite = (value: { providerID: string; modelID: string } | undefined) =>
    value !== undefined &&
    local.model.favorite().some((item) => item.providerID === value.providerID && item.modelID === value.modelID)
  // Every row carries its maximum context window; favorites and (outside new designs) free status share the slot.
  const context = (model: ModelInfo) => formatContextWindow(model.limit?.context)
  const trailing = (model: ModelInfo, favorite: boolean) => {
    const window = context(model)
    if (newDesigns()) {
      if (!window && !favorite) return undefined
      return (
        <>
          {window}
          {window && favorite ? " " : undefined}
          {favorite ? <FavoriteMarker /> : undefined}
        </>
      )
    }
    return [isFreeModel(model) ? "Free" : undefined, window].filter(Boolean).join(" · ") || undefined
  }
  // OpenCode's own free models get their own group at the end of the list instead of joining "OpenCode".
  const freeGroup = (model: ModelInfo) =>
    newDesigns() && !integrationID() && model.providerID === "opencode" && isFreeModel(model)

  const connected = useConnected()
  const providers = createMemo(
    () => new Map((data.location.provider.list(location.ref) ?? []).map((item) => [item.id, item])),
  )
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])
  // Opening the menu re-syncs the catalog from the server, so values changed
  // meanwhile (a provider's context window, a newly discovered model) show up
  // without restarting the TUI.
  data.location.model.invalidate(location.ref)
  void data.location.model.sync(location.ref).catch(() => undefined)

  // Right after a sign-in, some providers are still discovering their models, such as a LiteLLM proxy's deployments,
  // so an empty list says it is loading for a while before saying it is empty. A gateway such as LiteLLM adds its
  // provider only once it has discovered them, so an integration still without one by then, such as a web search
  // key, lists every model instead.
  const renderer = useRenderer()
  const [discovering, setDiscovering] = createSignal(props.integrationID !== undefined)
  const [integrationID, setIntegrationID] = createSignal(props.integrationID)
  if (props.integrationID) {
    const id = props.integrationID
    const timer = renderer.clock.setTimeout(() => {
      setDiscovering(false)
      if (![...providers().values()].some((provider) => provider.integrationID === id || provider.id === id))
        setIntegrationID(undefined)
    }, 10_000)
    onCleanup(() => renderer.clock.clearTimeout(timer))
  }

  const showExtra = createMemo(() => connected() && !integrationID())

  // Built apart from the query so that typing reuses the same options and the list keeps its rows instead of
  // rebuilding one per model on every key.
  const modelOptions = createMemo(() =>
    sortModelOptions(
      models()
        .filter((model) => model.status !== "deprecated")
        .filter(
          (model) =>
            !integrationID() ||
            model.providerID === integrationID() ||
            providers().get(model.providerID)?.integrationID === integrationID(),
        )
        .map((model) => {
          const provider = providers().get(model.providerID)
          const value = { providerID: model.providerID, modelID: model.id }
          const favorite = isFavorite(value)
          const access = modelAccess(provider, model)
          return {
            value,
            providerID: model.providerID,
            providerName: provider?.name ?? model.providerID,
            title: model.name,
            titleView: (
              <>
                <ModelAccessDot access={access} /> {model.name}
              </>
            ),
            // Typing "local", "free" or "paid" filters the list.
            tags: `${access} ${provider?.name ?? model.providerID}`,
            releaseDate: model.time.released,
            description: newDesigns() ? undefined : favorite ? t(lang(), "model.favoriteDesc") : undefined,
            category: connected() ? (freeGroup(model) ? "Free" : (provider?.name ?? model.providerID)) : undefined,
            footer: trailing(model, favorite),
            // Search results name the provider inline. The trailing slot keeps the favorite marker instead of
            // falling back to the provider name.
            searchDescription: newDesigns() ? (provider?.name ?? model.providerID) : undefined,
            // Outside new designs the search row uses the trailing slot for the provider, so keep the context window
            // there too instead of falling back to the grouped category.
            searchFooter: newDesigns()
              ? (trailing(model, favorite) ?? "")
              : [provider?.name ?? model.providerID, context(model)].filter(Boolean).join(" · "),
            free: isFreeModel(model),
            onSelect() {
              props.onSelect(model.providerID, model.id)
            },
          }
        }),
      connected(),
    ),
  )

  const options = createMemo(() => {
    const needle = query().trim()
    if (needle)
      return prioritizeFavorites(
        sortModelOptions(
          fuzzysort.go(needle, modelOptions(), { keys: ["title", "category", "tags"] }).map((item) => item.obj),
          false,
        ),
        favoritePriority,
      )

    const showSections = showExtra()
    const favorites = connected() ? (newDesigns() ? favoritesAtOpen : local.model.favorite()) : []
    const recents = local.model.recent()

    function toOptions(items: typeof favorites, category: string) {
      if (!showSections) return []
      return items.flatMap((item) => {
        const model = models().find((model) => model.providerID === item.providerID && model.id === item.modelID)
        if (!model) return []
        const provider = providers().get(model.providerID)
        const access = modelAccess(provider, model)
        return [
          {
            key: item,
            value: { providerID: model.providerID, modelID: model.id },
            title: model.name,
            titleView: (
              <>
                <ModelAccessDot access={access} /> {model.name}
              </>
            ),
            tags: `${access} ${provider?.name ?? model.providerID}`,
            releaseDate: model.time.released,
            description: provider?.name ?? model.providerID,
            category,
            footer: trailing(model, isFavorite(item)),
            onSelect: () => {
              props.onSelect(model.providerID, model.id)
            },
          },
        ]
      })
    }

    const favoriteOptions = toOptions(favorites, t(lang(), "model.favorites"))
    const recentOptions = toOptions(
      recents.filter(
        (item) => !favorites.some((fav) => fav.providerID === item.providerID && fav.modelID === item.modelID),
      ),
      t(lang(), "model.recent"),
    )

    const listed = modelOptions().filter((option) => {
      if (!showSections) return true
      // Favorites move to their section; recents stay listed under their
      // provider as well as appearing in Recent.
      if (
        favorites.some((item) => item.providerID === option.value.providerID && item.modelID === option.value.modelID)
      )
        return false
      return true
    })

    if (!connected()) return prioritizeFavorites(listed, favoritePriority)

    return [
      ...favoriteOptions,
      ...recentOptions,
      ...listed.filter((option) => option.category !== "Free"),
      ...listed.filter((option) => option.category === "Free"),
    ]
  })

  const title = createMemo(
    () =>
      (integrationID() &&
        data.location.integration.list(location.ref)?.find((item) => item.id === integrationID())?.name) ||
      t(lang(), "model.select"),
  )

  return (
    <DialogSelect<ReturnType<typeof options>[number]["value"]>
      searchInTitle
      titlePlaceholder={t(lang(), "model.search")}
      description={t(lang(), "model.legend")}
      options={options()}
      actions={[
        {
          command: "model.dialog.provider",
          title: newDesigns()
            ? connected()
              ? t(lang(), "model.connectIntegration")
              : t(lang(), "model.viewAllIntegrations")
            : connected()
              ? t(lang(), "model.connectIntegrationOld")
              : t(lang(), "model.viewAllIntegrationsOld"),
          selection: "none",
          onTrigger: props.onConnect,
        },
        {
          command: "model.dialog.hfSearch",
          title: t(lang(), "model.hfSearch"),
          selection: "none",
          onTrigger: props.onHfSearch,
        },
        {
          command: "model.dialog.favorite",
          title: newDesigns() ? (option) => (isFavorite(option?.value) ? t(lang(), "freeModels.unfavorite") : t(lang(), "freeModels.favorite")) : t(lang(), "model.favoriteOld"),
          onTrigger: (option) => {
            local.model.toggleFavorite(option.value as { providerID: string; modelID: string })
          },
        },
        subagentAction,
      ]}
      onFilter={setQuery}
      emptyView={
        discovering() ? (
          <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
            <Spinner>{t(lang(), "model.loading")}</Spinner>
          </box>
        ) : undefined
      }
      flat={true}
      skipFilter={true}
      title={title()}
      current={local.model.current()}
    />
  )
}
