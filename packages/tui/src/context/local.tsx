import { AgentModels } from "@opencode/schema/agent-models"
import { isHarnessAgent } from "../component/agent-config"
import { createStore } from "solid-js/store"
import { dedupeWith } from "effect/Array"
import { createSimpleContext } from "./helper"
import { batch, createEffect, createMemo, onCleanup } from "solid-js"
import { useEvent } from "./event"
import path from "path"
import { useTuiPaths } from "./runtime"
import { useArgs } from "./args"
import { RGBA } from "@opentui/core"
import { readJson, writeJsonAtomic } from "../util/persistence"
import {
  createModelPreferenceRepository,
  cycleModelVariant,
  favoriteModels,
  modelPreferenceKey,
  normalizeModelVariant,
  recentModels,
  type ModelPreference,
  type ModelPreferenceModel,
} from "../model-preference"
import { useTheme } from "./theme"
import { useConfig, useNewDesigns } from "../config"
import { useToast } from "../ui/toast"
import { useRoute } from "./route"
import { useClient } from "./client"
import { useData } from "./data"
import { usePermission } from "./permission"
import { useLocation } from "./location"
import { parse } from "../util/model"
import { t } from "../i18n"

export const { use: useLocal, provider: LocalProvider } = createSimpleContext({
  name: "Local",
  init: () => {
    const client = useClient()
    const config = useConfig().data
    const lang = () => config.language
    const data = useData()
    const toast = useToast()
    const theme = useTheme()
    const newDesigns = useNewDesigns()
    const route = useRoute()
    const paths = useTuiPaths()
    const args = useArgs()
    const event = useEvent()
    const permission = usePermission()
    const location = useLocation()

    const models = () => data.location.model.list(location.ref)
    const providers = () => data.location.provider.list(location.ref)

    // Indexed because the model picker looks up every model, and catalogs such as OpenRouter's hold thousands.
    const modelIndex = createMemo(
      () =>
        new Map(
          (models() ?? []).map((item) => [modelPreferenceKey({ providerID: item.providerID, modelID: item.id }), item]),
        ),
    )

    function findModel(model: ModelPreferenceModel) {
      return modelIndex().get(modelPreferenceKey(model))
    }

    function isModelValid(model: ModelPreferenceModel) {
      return !!findModel(model)
    }

    function getFirstValidModel(...modelFns: (() => ModelPreferenceModel | undefined)[]) {
      for (const modelFn of modelFns) {
        const model = modelFn()
        if (model && isModelValid(model)) return model
      }
    }

    function createAgent() {
      // Harness agents register as mode subagent, but once the user enables
      // their harness they join the switchable set (Shift+Tab / badge cycle);
      // discovered-but-unenabled harnesses never register, and built-in
      // subagent agents (explore, general, …) stay excluded.
      const primaryAgents = createMemo(() =>
        (data.location.agent.list(location.ref) ?? []).filter(
          (agent) => agent.mode !== "subagent" || isHarnessAgent(agent.id),
        ),
      )
      const agents = createMemo(() => primaryAgents().filter((agent) => !agent.hidden))
      const visibleAgents = createMemo(() =>
        (data.location.agent.list(location.ref) ?? []).filter((agent) => !agent.hidden),
      )
      const [agentStore, setAgentStore] = createStore({
        current: undefined as string | undefined,
        draftBySession: {} as Record<string, { agent?: string } | undefined>,
      })
      onCleanup(event.on("session.deleted", (evt) => setAgentStore("draftBySession", evt.data.sessionID, undefined)))
      onCleanup(
        event.on("session.agent.selected", (evt) => {
          // Keep an entry after acknowledgment: CLI defaults must not override a user's later choice.
          if (agentStore.draftBySession[evt.data.sessionID]?.agent === evt.data.agent)
            setAgentStore("draftBySession", evt.data.sessionID, { agent: undefined })
        }),
      )
      const colors = createMemo(() => {
        // The new designs palette keeps its vivid accent at 400; 200 there is a muted tint.
        const step = newDesigns() ? 400 : 200
        return dedupeWith(
          theme.categorical.map((scale) => scale[step]),
          (first, second) => first.equals(second),
        )
      })
      return {
        list() {
          return agents()
        },
        current() {
          const draft = route.data.type === "session" ? agentStore.draftBySession[route.data.sessionID] : undefined
          const selected =
            route.data.type === "session"
              ? (draft?.agent ??
                (draft ? undefined : args.agent) ??
                data.session.get(route.data.sessionID)?.agent ??
                agentStore.current)
              : agentStore.current
          // A command can switch the session to a hidden agent, which stays out of the list but is still in use.
          return primaryAgents().find((agent) => agent.id === selected) ?? agents().at(0)
        },
        set(id: string) {
          if (!agents().some((agent) => agent.id === id))
            return toast.show({
              variant: "warning",
              message: t(lang(), "local.agentNotFound", { id }),
              duration: 3000,
            })
          batch(() => {
            const changed = this.current()?.id !== id
            if (changed) model.remember()
            setAgentStore("current", id)
            if (route.data.type === "session") setAgentStore("draftBySession", route.data.sessionID, { agent: id })
            // Retain both selections while agent and model commits arrive separately.
            const selected = changed && route.data.type === "session" ? model.current() : undefined
            if (selected) model.set(selected)
          })
        },
        move(direction: 1 | -1) {
          batch(() => {
            const current = this.current()
            if (!current) return
            let next = agents().findIndex((agent) => agent.id === current.id) + direction
            if (next < 0) next = agents().length - 1
            if (next >= agents().length) next = 0
            const value = agents()[next]
            this.set(value.id)
          })
        },
        color(id: string) {
          const index = visibleAgents().findIndex((agent) => agent.id === id)
          if (index === -1) return colors()[0]
          const agent = visibleAgents()[index]

          if (agent?.color) return RGBA.fromHex(agent.color)
          return colors()[index % colors().length]
        },
      }
    }

    const agent = createAgent()

    function createModel() {
      type ModelSelection = ModelPreferenceModel & { variant?: string }
      const [preferences, setPreferences] = createStore<ModelPreference & { ready: boolean }>({
        ready: false,
        recent: [],
        favorite: [],
        variant: {},
      })
      const [selectionState, setSelectionState] = createStore<{
        newSessionModelByLocationAgent: Record<string, ModelPreferenceModel | undefined>
        selectionBySessionAgent: Record<string, Record<string, ModelSelection | undefined> | undefined>
      }>({
        newSessionModelByLocationAgent: {},
        selectionBySessionAgent: {},
      })

      const repository = createModelPreferenceRepository(path.join(paths.state, "model.json"))
      const pendingSelectionCommits = new Map<string, { agentID: string; selection: string }>()
      const selectionKey = (value: ModelSelection) =>
        `${modelPreferenceKey(value)}:${normalizeModelVariant(value.variant) ?? "default"}`
      const trackSessionCommit = (
        sessionID: string,
        value: { providerID: string; id: string; variant?: string },
        agentID: string,
      ) => {
        const committed = {
          agentID,
          selection: selectionKey({ providerID: value.providerID, modelID: value.id, variant: value.variant }),
        }
        pendingSelectionCommits.set(sessionID, committed)
        // An unchanged model emits no event; the agent may be the only durable change.
        reconcileSessionSelection(sessionID)
        return () => {
          if (pendingSelectionCommits.get(sessionID) === committed) pendingSelectionCommits.delete(sessionID)
        }
      }

      // Commit-on-select: a model pick is live the moment it is made — the
      // server stamps session.model immediately, idle sessions included. Idle
      // picks used to stay a local draft until the next composer submit, so a
      // wake that did not come from the composer (queued prompt delivery,
      // timer, goal, subagent report) ran its first step — or an entire short
      // turn — on the model the user had already left behind.
      const commitSelection = (
        sessionID: string,
        selection: { providerID: string; modelID: string; variant?: string },
        agentID: string,
      ) => {
        const cancel = trackSessionCommit(
          sessionID,
          { providerID: selection.providerID, id: selection.modelID, variant: selection.variant },
          agentID,
        )
        void client.api.session
          .switchModel({
            sessionID,
            model: {
              providerID: selection.providerID,
              id: selection.modelID,
              ...(selection.variant ? { variant: selection.variant } : {}),
            },
          })
          .catch((error) => {
            cancel()
            toast.error(error)
          })
      }

      function applyPreferences(value: ModelPreference) {
        batch(() => {
          setPreferences("recent", value.recent)
          setPreferences("favorite", value.favorite)
          setPreferences("variant", value.variant)
          setPreferences("ready", true)
        })
      }

      onCleanup(repository.subscribe(applyPreferences))

      const configuredModel = createMemo(() => {
        const entry = data.location.config
          .list(location.ref)
          ?.findLast((entry) => entry.type === "document" && entry.info.model !== undefined)
        const configured = entry?.type === "document" ? entry.info.model : undefined
        if (!configured) return
        return typeof configured === "string"
          ? { ...parse(configured), variant: undefined }
          : { providerID: configured.providerID, modelID: configured.model, variant: configured.variant }
      })

      const fallbackModel = createMemo(() => {
        if (args.model) {
          const { providerID, modelID } = parse(args.model)
          if (isModelValid({ providerID, modelID })) {
            return {
              providerID,
              modelID,
            }
          }
        }

        const configured = configuredModel()
        if (configured && isModelValid(configured)) return configured

        for (const item of preferences.recent) {
          if (isModelValid(item)) {
            return item
          }
        }

        const model = models()?.[0]
        if (!model) return undefined
        return {
          providerID: model.providerID,
          modelID: model.id,
        }
      })

      const newSessionModel = createMemo(() => {
        const a = agent.current()
        return getFirstValidModel(
          () => a && selectionState.newSessionModelByLocationAgent[locationAgentKey(a.id)],
          () => a?.model && { providerID: a.model.providerID, modelID: a.model.id },
          fallbackModel,
        )
      })

      const currentSelection = createMemo<ModelSelection | undefined>(() => {
        if (route.data.type === "session") return sessionSelection(route.data.sessionID)
        const model = newSessionModel()
        if (!model) return
        return preferredSelection(model)
      })

      const currentModel = createMemo(() => {
        const selection = currentSelection()
        if (!selection) return
        return { providerID: selection.providerID, modelID: selection.modelID }
      })

      function locationAgentKey(agentID: string) {
        const ref = location.ref ?? data.location.default()
        return `${JSON.stringify([ref.directory, ref.workspaceID])}:${agentID}`
      }

      function preferredSelection(model: ModelPreferenceModel): ModelSelection {
        const configured = agent.current()?.model
        const fallback = configuredModel()
        const preferred = preferences.variant[modelPreferenceKey(model)]
        const variant = normalizeModelVariant(
          preferred ??
            (configured?.providerID === model.providerID && configured.id === model.modelID
              ? configured.variant
              : undefined) ??
            (fallback?.providerID === model.providerID && fallback.modelID === model.modelID
              ? fallback.variant
              : undefined),
        )
        const info = findModel(model)
        return { ...model, variant: info?.variants.some((item) => item.id === variant) ? variant : undefined }
      }

      function durableSelection(sessionID: string): ModelSelection | undefined {
        const model = data.session.get(sessionID)?.model
        if (!model) return
        return {
          providerID: model.providerID,
          modelID: model.id,
          variant: normalizeModelVariant(model.variant),
        }
      }

      function sessionSelection(sessionID: string) {
        const current = agent.current()
        if (!current) return
        const session = data.session.get(sessionID)
        // A session whose agent is not switchable (subagent-mode, e.g. a
        // delegated audit run) resolves current() to a primary fallback, so
        // the agent match alone would skip its durable model and restore the
        // configured default instead. The session's own model still wins
        // there; only a genuine switch to another primary agent skips it.
        const sessionAgent = session?.agent
        const primary =
          sessionAgent !== undefined &&
          (data.location.agent.list(location.ref) ?? []).some(
            (agent) => agent.id === sessionAgent && agent.mode !== "subagent",
          )
        const picked = AgentModels.pick(session?.metadata?.[AgentModels.KEY], current.id)
        const selected =
          selectionState.selectionBySessionAgent[sessionID]?.[current.id] ??
          // Durable per-agent pick (stamped by the server on every
          // switchModel) — survives restarts and never leaks across
          // agents. It only applies while the current agent differs from
          // the session's own agent: for the session's agent, session.model
          // is authoritative and the pick can lag it (the metadata stamp
          // lands in the client store after the model event), so a stale
          // pick must never override the durable model.
          (sessionAgent !== current.id && picked
            ? {
                providerID: picked.providerID,
                modelID: picked.id,
                variant: normalizeModelVariant(picked.variant),
              }
            : undefined) ??
          (!sessionAgent || sessionAgent === current.id || !primary ? durableSelection(sessionID) : undefined)
        if (selected) {
          const info = models()?.find((item) => item.providerID === selected.providerID && item.id === selected.modelID)
          return {
            ...selected,
            variant:
              !info || info.variants.some((variant) => variant.id === selected.variant) ? selected.variant : undefined,
          }
        }
        const model = newSessionModel()
        return model && preferredSelection(model)
      }

      function setSessionSelection(sessionID: string, agentID: string, selection: ModelSelection | undefined) {
        setSelectionState("selectionBySessionAgent", sessionID, {
          ...selectionState.selectionBySessionAgent[sessionID],
          [agentID]: selection,
        })
      }

      function setSessionDraft(sessionID: string, selection: ModelSelection) {
        const current = agent.current()
        if (!current) return
        const durable = durableSelection(sessionID)
        const session = data.session.get(sessionID)
        setSessionSelection(
          sessionID,
          current.id,
          (!session?.agent || session.agent === current.id) &&
            durable &&
            selectionKey(durable) === selectionKey(selection)
            ? undefined
            : selection,
        )
      }

      function selectModel(model: ModelPreferenceModel) {
        if (route.data.type === "session") {
          const sessionID = route.data.sessionID
          const current = sessionSelection(sessionID)
          const next =
            current?.providerID === model.providerID && current.modelID === model.modelID
              ? current
              : preferredSelection(model)
          setSessionDraft(sessionID, next)
          const agentID = agent.current()?.id
          // An unchanged selection must not re-commit: it would spend a
          // redundant switchModel round trip (e.g. the Go-upsell switch and
          // the follow-up resend both land on the same model).
          if (agentID && !(current && selectionKey(current) === selectionKey(next))) {
            commitSelection(sessionID, next, agentID)
          }
          return true
        }
        const current = agent.current()
        if (!current) return false
        setSelectionState("newSessionModelByLocationAgent", locationAgentKey(current.id), model)
        return true
      }

      function reconcileSessionSelection(sessionID: string) {
        const expected = pendingSelectionCommits.get(sessionID)
        const durable = durableSelection(sessionID)
        if (!expected || !durable || data.session.get(sessionID)?.agent !== expected.agentID) return
        if (selectionKey(durable) !== expected.selection) return
        pendingSelectionCommits.delete(sessionID)
        // Inactive agents keep their remembered choices after another agent commits.
        if (
          route.data.type !== "session" ||
          route.data.sessionID !== sessionID ||
          agent.current()?.id !== expected.agentID
        )
          return
        const draft = selectionState.selectionBySessionAgent[sessionID]?.[expected.agentID]
        if (draft && selectionKey(draft) === expected.selection)
          setSessionSelection(sessionID, expected.agentID, undefined)
      }

      onCleanup(event.on("session.model.selected", (evt) => reconcileSessionSelection(evt.data.sessionID)))
      onCleanup(event.on("session.agent.selected", (evt) => reconcileSessionSelection(evt.data.sessionID)))

      onCleanup(
        event.on("session.deleted", (evt) => {
          pendingSelectionCommits.delete(evt.data.sessionID)
          setSelectionState("selectionBySessionAgent", evt.data.sessionID, undefined)
        }),
      )

      // Safety net for commit-on-select: every pick commits immediately
      // (selectModel, variant.set), but an uncommitted draft can still linger —
      // e.g. after a failed commit. While the session runs, reconcile any such
      // draft into the server now; the step already streaming finishes on the
      // old model, so nothing is interrupted.
      createEffect(() => {
        if (route.data.type !== "session") return
        const sessionID = route.data.sessionID
        if (data.session.status(sessionID) !== "running") return
        const agentID = agent.current()?.id
        if (!agentID) return
        const draft = selectionState.selectionBySessionAgent[sessionID]?.[agentID]
        if (!draft) return
        // A commit for this very selection is already in flight — the safety
        // net must not duplicate it (e.g. Go-upsell switch + running resend).
        const pending = pendingSelectionCommits.get(sessionID)
        if (pending && pending.agentID === agentID && pending.selection === selectionKey(draft)) return
        const durable = durableSelection(sessionID)
        if (durable && selectionKey(durable) === selectionKey(draft)) return
        const cancel = trackSessionCommit(
          sessionID,
          { providerID: draft.providerID, id: draft.modelID, variant: draft.variant },
          agentID,
        )
        void client.api.session
          .switchModel({
            sessionID,
            model: {
              providerID: draft.providerID,
              id: draft.modelID,
              ...(draft.variant ? { variant: draft.variant } : {}),
            },
          })
          .catch((error) => {
            cancel()
            toast.error(error)
          })
      })

      return {
        current: currentModel,
        selection: currentSelection,
        remember() {
          const current = agent.current()
          const selection = currentSelection()
          if (route.data.type !== "session" || !current || !selection) return
          setSessionSelection(route.data.sessionID, current.id, { ...selection })
        },
        available(model = currentModel()) {
          return model ? isModelValid(model) : false
        },
        trackSessionCommit,
        get ready() {
          return preferences.ready
        },
        get catalogReady() {
          return models() !== undefined
        },
        recent() {
          return preferences.recent
        },
        favorite() {
          return preferences.favorite
        },
        parsed: createMemo(() => {
          const value = currentSelection()
          if (!value) {
            return {
              provider: "Connect a provider",
              model: "No provider selected",
              reasoning: false,
            }
          }
          const provider = providers()?.find((item) => item.id === value.providerID)
          const info = findModel(value)
          return {
            provider: provider?.name ?? value.providerID,
            model: info?.name ?? `${value.modelID} (unavailable)`,
            reasoning: (info?.variants?.length ?? 0) !== 0,
          }
        }),
        cycle(direction: 1 | -1) {
          const current = currentSelection()
          if (!current) return
          const recent = preferences.recent.filter(isModelValid)
          const index = recent.findIndex((x) => x.providerID === current.providerID && x.modelID === current.modelID)
          let next = index === -1 ? (direction === 1 ? 0 : recent.length - 1) : index + direction
          if (next < 0) next = recent.length - 1
          if (next >= recent.length) next = 0
          const val = recent[next]
          if (!val) return
          selectModel({ ...val })
        },
        cycleFavorite(direction: 1 | -1) {
          const favorites = preferences.favorite.filter((item) => isModelValid(item))
          if (!favorites.length) {
            toast.show({
              variant: "info",
              message: t(lang(), "local.favoriteNeeded"),
              duration: 3000,
            })
            return
          }
          const current = currentSelection()
          let index = -1
          if (current) {
            index = favorites.findIndex((x) => x.providerID === current.providerID && x.modelID === current.modelID)
          }
          if (index === -1) {
            index = direction === 1 ? 0 : favorites.length - 1
          } else {
            index += direction
            if (index < 0) index = favorites.length - 1
            if (index >= favorites.length) index = 0
          }
          const next = favorites[index]
          if (!next) return
          if (!selectModel({ ...next })) return
          setPreferences("recent", recentModels(next, preferences.recent))
          void repository.addRecent(next).catch(() => undefined)
        },
        set(model: { providerID: string; modelID: string }, options?: { recent?: boolean }) {
          batch(() => {
            if (!isModelValid(model)) return
            if (!selectModel(model)) return
            if (options?.recent) {
              setPreferences("recent", recentModels(model, preferences.recent))
              void repository.addRecent(model).catch(() => undefined)
            }
          })
        },
        toggleFavorite(model: { providerID: string; modelID: string }) {
          batch(() => {
            if (!isModelValid(model)) return
            const exists = preferences.favorite.some(
              (x) => x.providerID === model.providerID && x.modelID === model.modelID,
            )
            setPreferences("favorite", favoriteModels(model, preferences.favorite, !exists))
            void repository.setFavorite(model, !exists).catch(() => undefined)
          })
        },
        variant: {
          selected() {
            return currentSelection()?.variant
          },
          current() {
            return this.selected()
          },
          list() {
            const m = currentSelection()
            if (!m) return []
            return findModel(m)?.variants?.map((variant) => variant.id) ?? []
          },
          set(value: string | undefined) {
            const m = currentSelection()
            if (!m) return
            if (route.data.type === "session") {
              const next = { ...m, variant: normalizeModelVariant(value) }
              setSessionDraft(route.data.sessionID, next)
              const agentID = agent.current()?.id
              if (agentID) commitSelection(route.data.sessionID, next, agentID)
            }
            setPreferences("variant", modelPreferenceKey(m), value ?? "default")
            void repository.saveVariant(m, value).catch(() => undefined)
          },
          cycle() {
            const variants = this.list()
            if (variants.length === 0) return
            this.set(cycleModelVariant(this.current(), variants))
          },
        },
      }
    }

    const model = createModel()

    function createSession() {
      const [sessionStore, setSessionStore] = createStore<{
        ready: boolean
        pinned: string[]
      }>({
        ready: false,
        pinned: [],
      })

      const filePath = path.join(paths.state, "session.json")
      const state = {
        pending: false,
      }

      function save() {
        if (!sessionStore.ready) {
          state.pending = true
          return
        }
        state.pending = false
        void writeJsonAtomic(filePath, {
          pinned: sessionStore.pinned,
        })
      }

      readJson<unknown>(filePath)
        .then((x) => {
          if (!x || typeof x !== "object") return
          const pinned = (x as Record<string, unknown>).pinned
          if (Array.isArray(pinned))
            setSessionStore(
              "pinned",
              pinned.filter((item): item is string => typeof item === "string"),
            )
        })
        .catch(() => {})
        .finally(() => {
          setSessionStore("ready", true)
          if (state.pending) save()
        })

      createEffect(() => {
        if (config.tabs.enabled || client.connection.status() !== "connected") return
        for (const id of sessionStore.pinned) {
          if (data.session.get(id) || data.session.missing(id)) continue
          void data.session.sync(id).catch(() => undefined)
        }
      })

      const slots = createMemo(() =>
        sessionStore.pinned
          .filter((id) => {
            const session = data.session.get(id)
            return session && !session.parentID && session.time.archived === undefined
          })
          .slice(0, 9),
      )

      function prune(sessionID: string) {
        batch(() => {
          if (sessionStore.pinned.includes(sessionID)) {
            setSessionStore(
              "pinned",
              sessionStore.pinned.filter((x) => x !== sessionID),
            )
          }
          save()
        })
      }

      event.on("session.deleted", (evt) => {
        prune(evt.data.sessionID)
      })

      return {
        get ready() {
          return sessionStore.ready
        },
        pinned() {
          return sessionStore.pinned
        },
        slots,
        isPinned(sessionID: string) {
          return sessionStore.pinned.includes(sessionID)
        },
        togglePin(sessionID: string) {
          batch(() => {
            const exists = sessionStore.pinned.includes(sessionID)
            const next = exists
              ? sessionStore.pinned.filter((x) => x !== sessionID)
              : [...sessionStore.pinned, sessionID]
            setSessionStore("pinned", next)
            save()
          })
        },
        quickSwitch(slot: number) {
          const target = slots()[slot - 1]
          if (!target) return
          if (route.data.type === "session" && route.data.sessionID === target) return
          route.navigate({ type: "session", sessionID: target })
        },
      }
    }

    const session = createSession()

    const result = {
      model,
      agent,
      session,
      permission,
    }
    return result
  },
})
