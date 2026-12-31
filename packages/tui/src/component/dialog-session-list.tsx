import { createMemo, createResource, createSignal, onMount, Show, type JSX } from "solid-js"
import path from "path"
import type { SessionInfo } from "@opencode/client"
import { Project } from "@opencode/schema/project"
import { TextAttributes, type RGBA } from "@opentui/core"
import { DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useRoute } from "../context/route"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { Locale } from "../util/locale"
import { useTheme } from "../context/theme"
import { useClient } from "../context/client"
import { useLocal } from "../context/local"
import { createDebouncedSignal } from "../util/signal"
import { useToast } from "../ui/toast"
import { DialogSessionRename } from "./dialog-session-rename"
import { Spinner } from "./spinner"
import { errorMessage } from "../util/error"
import { useSessionTabs } from "../context/session-tabs"
import { useStorage } from "../context/storage"
import { useConfig, useNewDesigns } from "../config"
import { parseSessionID } from "@opencode/util/session-mention"
import { withTimestampedFallback } from "@opencode/util/session-title-fallback"
import { projectName } from "../util/project"
import { useLocation } from "../context/location"
import { t } from "../i18n"

export function DialogSessionList() {
  const dialog = useDialog()
  const route = useRoute()
  const data = useData()
  const theme = useTheme().surface("dialog")
  const client = useClient()
  const local = useLocal()
  const sessionTabs = useSessionTabs()
  const config = useConfig().data
  const lang = () => config.language
  const newDesigns = useNewDesigns()
  const toast = useToast()
  const activeLocation = useLocation()
  const [filter, setFilter] = createSignal("")
  const shortcuts = Keymap.useShortcuts()
  const [search, setSearch] = createDebouncedSignal("", 150)
  const [toDelete, setToDelete] = createSignal<string>()
  const [prefs, updatePrefs] = useStorage().store("session-list", {
    initial: { allProjects: config.tabs?.scope !== "cwd" },
  })
  const allProjects = () => prefs.allProjects
  const pickerLocation = () =>
    (route.data.type === "session" ? data.session.get(route.data.sessionID)?.location : undefined) ??
    activeLocation.ref ??
    data.location.default()

  const [searchResults, { mutate: setSearchResults }] = createResource(
    () => ({
      query: search().trim(),
      allProjects: allProjects(),
      location: pickerLocation(),
    }),
    async ({ query, allProjects, location }) => {
      try {
        if (!data.location.info(location)) await data.location.sync(location)
        const current = data.location.info(location)
        if (!current) throw new Error("Location unavailable")
        const exactID = parseSessionID(query)
        const [listed, exact] = await Promise.all([
          client.api.session.list({
            ...(allProjects
              ? {}
              : current.project.id === Project.ID.global
                ? { directory: current.directory }
                : {
                    project: current.project.id,
                    subpath: path.relative(current.project.directory, current.directory).replaceAll("\\", "/"),
                  }),
            ...(query ? { search: query } : {}),
            limit: 50,
            order: "desc",
            parentID: null,
            archived: false,
          }),
          exactID
            ? client.api.session
                .get({ sessionID: exactID })
                .then((session) => (session.id === exactID ? session : undefined))
                .catch(() => undefined)
            : Promise.resolve(undefined),
        ])
        const sessions = exact ? [exact, ...listed.data.filter((session) => session.id !== exact.id)] : listed.data
        return { query, allProjects, sessions, error: undefined }
      } catch (error) {
        // A transient transport failure must degrade search, not crash the TUI
        // through the root ErrorBoundary when the errored resource is read.
        return { query, allProjects, sessions: [] as SessionInfo[], error }
      }
    },
  )

  const currentSessionID = createMemo(() => (route.data.type === "session" ? route.data.sessionID : undefined))
  const localSessions = createMemo(() => {
    const raw = filter().trim()
    const query = raw.toLowerCase()
    const exactID = parseSessionID(raw)
    if (exactID) {
      const exact = data.session.get(exactID)
      if (exact) return [exact]
    }
    const current = data.location.info(pickerLocation())
    const sessions = data.session
      .list()
      .filter(
        (session) =>
          session.time.archived === undefined &&
          (allProjects() ||
            (session.projectID === current?.project.id && session.location.directory === current.directory)),
      )
    if (!query) return sessions
    return sessions.filter((session) => !session.parentID && matches(session, query))
  })
  const sessions = createMemo(() => {
    const query = filter().trim()
    const local = localSessions()
    if (query !== search().trim()) return searchResults.latest?.sessions ?? local
    if (searchResults.loading) return searchResults.latest?.sessions ?? []
    const result = searchResults()
    if (result?.query !== query || result.allProjects !== allProjects() || result.error) return local
    return result.sessions
  })
  const searchState = createMemo(() => {
    const query = filter().trim()
    if (query !== search().trim() || searchResults.loading)
      return { message: query ? t(lang(), "sessions.searching") : t(lang(), "sessions.loading"), error: false }
    const result = searchResults()
    if (result?.query === query && result.error)
      return {
        message: query ? t(lang(), "sessions.searchFailed") : t(lang(), "sessions.loadFailed"),
        error: true,
      }
    return { message: query ? t(lang(), "sessions.noneFound") : t(lang(), "sessions.noneAvailable"), error: false }
  })

  const quickSwitchHint = createMemo(() => {
    if (sessionTabs.enabled()) return
    const first = shortcuts.get("session.quick_switch.1")
    const last = shortcuts.get("session.quick_switch.9")
    if (!first || !last) return
    return quickSwitchRange(first, last)
  })
  const quickSwitchFooterHints = createMemo(() => {
    const hint = quickSwitchHint()
    return hint && local.session.slots().length > 0 ? [{ title: t(lang(), "sessions.switchHint"), label: hint }] : []
  })
  const currentProjectName = createMemo(() => {
    const current = data.location.info(pickerLocation())
    if (!current) return ""
    const project = data.project.get(current.project.id)
    return projectName(project) ?? ""
  })

  const sessionMap = createMemo(() => {
    const query = filter().trim()
    const exactID = parseSessionID(query)
    const result = new Map(
      sessions()
        .filter((session) => !session.parentID || session.id === exactID)
        .map((session) => [session.id, session]),
    )
    if (sessionTabs.enabled()) return result

    // Pins are global, even when the current directory or page excludes them.
    const search = query.toLowerCase()
    for (const id of local.session.pinned()) {
      if (result.has(id)) continue
      const session = data.session.get(id)
      if (!session || session.parentID || session.time.archived !== undefined) continue
      if (search && !matches(session, search)) continue
      result.set(id, session)
    }
    return result
  })

  const options = createMemo(() => {
    const today = new Date().toDateString()
    const pinned = sessionTabs.enabled() ? [] : local.session.pinned().flatMap((id) => sessionMap().get(id) ?? [])
    const pinnedSet = new Set(pinned.map((session) => session.id))
    const slotByID = new Map(local.session.slots().map((sessionID, index) => [sessionID, index + 1]))

    const option = (session: SessionInfo, category: string) => {
      const directory = session.location.directory
      const project = data.project.get(session.projectID)
      // Show the project and the source directory so sessions from different
      // projects are distinguishable, especially in the all-projects view.
      const name = projectName(project)
      const footer = name ? Locale.truncate(`${name} · ${directory}`, 50) : undefined
      const slot = sessionTabs.enabled() ? undefined : slotByID.get(session.id)
      const deleting = toDelete() === session.id
      const attention = sessionTabs.status(session.id).attention
      return {
        title: deleting
          ? t(lang(), "sessions.deleteConfirm", { key: shortcuts.get("session.delete") ?? "" })
          : withTimestampedFallback(session),
        value: session.id,
        category,
        footer,
        bg: deleting ? theme.background.action.destructive.focused : undefined,
        fg: deleting ? theme.text.action.destructive.focused : undefined,
        gutter: sessionStatusGutter(
          theme,
          attention,
          !attention &&
            (data.session.status(session.id) === "running" ||
              data.session.family(session.id).some((id) => data.session.status(id) === "running")),
          slot === undefined ? undefined : () => <text fg={theme.hue.accent[200]}>{slot}</text>,
        ),
      }
    }

    const remaining = Array.from(sessionMap().values())
      .filter((session) => !pinnedSet.has(session.id))
      .map((session) => {
        const date = new Date(session.time.updated).toDateString()
        return option(session, date === today ? t(lang(), "sessions.today") : date)
      })

    return [...pinned.map((session) => option(session, t(lang(), "sessions.pinned"))), ...remaining]
  })

  onMount(() => dialog.setSize("large"))

  return (
    <DialogSelect
      title={t(lang(), "sessions.title")}
      titleView={
        <box flexDirection="row">
          <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
            {t(lang(), "sessions.title")}
          </text>
          <Show when={!allProjects() && currentProjectName()}>
            <text fg={theme.text.muted}>{t(lang(), "sessions.forProject", { project: currentProjectName() })}</text>
          </Show>
        </box>
      }
      searchInTitle
      titlePlaceholder={
        !allProjects() && currentProjectName() ? t(lang(), "sessions.searchIn", { project: currentProjectName() }) : t(lang(), "sessions.search")
      }
      options={options()}
      skipFilter={true}
      current={currentSessionID()}
      focusCurrent={false}
      preserveSelection
      onFilter={(query) => {
        setFilter(query)
        setSearch(query)
      }}
      bindings={[
        {
          bind: "ctrl+a",
          title: allProjects() ? t(lang(), "sessions.showCurrentDir") : t(lang(), "sessions.showAllProjects"),
          group: "Dialog",
          run: () => {
            void updatePrefs((draft) => {
              draft.allProjects = !draft.allProjects
            }).catch(() => {})
          },
        },
      ]}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={searchState().error ? theme.text.feedback.error.base : theme.text.muted}>
            {searchState().message}
          </text>
        </box>
      }
      noMatchView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={searchState().error ? theme.text.feedback.error.base : theme.text.muted}>
            {searchState().message}
          </text>
        </box>
      }
      onMove={() => setToDelete(undefined)}
      onSelect={(option) => {
        const selected = sessionMap().get(option.value)
        if (selected) activeLocation.set(selected.location)
        route.navigate({ type: "session", sessionID: option.value })
        dialog.clear()
      }}
      actions={[
        {
          command: "session.pin.toggle",
          title: t(lang(), "sessions.pinUnpin"),
          hidden: sessionTabs.enabled(),
          onTrigger: (option) => local.session.togglePin(option.value),
        },
        {
          command: "session.delete",
          title: t(lang(), "sessions.delete"),
          onTrigger: (option: { value: string }) => {
            if (toDelete() !== option.value) {
              setToDelete(option.value)
              return
            }
            void client.api.session
              .remove({ sessionID: option.value })
              .then(() => {
                setSearchResults((result) =>
                  result
                    ? { ...result, sessions: result.sessions.filter((session) => session.id !== option.value) }
                    : result,
                )
              })
              .catch((error) => {
                setToDelete(undefined)
                toast.show({
                  message: t(lang(), "sessions.deleteFailed", { error: errorMessage(error) }),
                  variant: "error",
                  duration: 5000,
                })
              })
          },
        },
        {
          command: "session.rename",
          title: t(lang(), "sessions.rename"),
          onTrigger: (option: { value: string }) => {
            // The row title may be the delete confirmation prompt, so prefill from the session itself.
            const session = sessionMap().get(option.value)
            DialogSessionRename.show(dialog, option.value, session && withTimestampedFallback(session))
          },
        },
      ]}
      footerHints={[
        ...(newDesigns() ? [] : quickSwitchFooterHints()),
        { title: allProjects() ? t(lang(), "sessions.hintCurrentDir") : t(lang(), "sessions.hintAllProjects"), label: "ctrl+a", side: "right" },
      ]}
    />
  )
}

function matches(session: SessionInfo, query: string) {
  return withTimestampedFallback(session).toLowerCase().includes(query) || session.id.toLowerCase().includes(query)
}

function quickSwitchRange(first: string, last: string) {
  const prefix = first.slice(0, -1)
  if (first.endsWith("1") && last === `${prefix}9`) return `${prefix}1-9`
  return t(undefined, "sessions.rangeThrough", { first, last })
}

export function sessionStatusGutter(
  theme: ReturnType<ReturnType<typeof useTheme>["surface"]>,
  attention: "permission" | "question" | false,
  running: boolean,
  fallback?: () => JSX.Element,
) {
  if (attention) {
    return (color: RGBA) => (
      <text
        fg={color === theme.text.action.primary.focused ? color : theme.text.feedback.warning.base}
        attributes={TextAttributes.BOLD}
      >
        {attention === "permission" ? "!" : "?"}
      </text>
    )
  }
  if (running) return (color: RGBA) => <Spinner color={color} />
  return fallback
}
