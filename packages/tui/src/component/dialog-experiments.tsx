import { createMemo, createSignal } from "solid-js"
import type { ConfigFlag } from "@opencode/schema/config/flag"
import { useConfig, useNewDesigns } from "../config"
import { flagEnabled, flagState } from "../config/flag"
import { useTuiApp } from "../context/runtime"
import { DIALOG_LIST_INSET } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useTheme } from "../context/theme"
import { useToast } from "../ui/toast"
import { t } from "../i18n"

type Experiment = {
  id: string
  titleKey: string
  descKey: string
  /** Whether the experiment is on when the config does not set it. */
  default?: boolean
  /**
   * The feature flag the entry switches, whose id is its key in the TUI config. A flag is on by default in local and
   * dev builds, so the entry shows its resolved value rather than only the config's.
   */
  flag?: ConfigFlag.Key
  /** A config path outside `experimental`, such as a connection switch. */
  path?: string[]
}

// In-flight features anyone can opt into. Each entry is temporary: an
// experiment either graduates (delete the entry, make the behavior
// unconditional) or dies (delete the entry and the branch it gated).
export const experiments: Experiment[] = [
  {
    id: "new-designs",
    titleKey: "experiments.newDesigns",
    descKey: "experiments.newDesignsDesc",
    default: true,
  },
  {
    id: "client-mcp",
    titleKey: "experiments.tuiTools",
    descKey: "experiments.tuiToolsDesc",
  },
  {
    id: "session-find",
    titleKey: "experiments.sessionFind",
    descKey: "experiments.sessionFindDesc",
  },
  {
    id: "compaction_fold",
    titleKey: "experiments.foldCompactions",
    descKey: "experiments.foldCompactionsDesc",
  },
  {
    id: "terminal-results",
    titleKey: "experiments.terminalBadges",
    descKey: "experiments.terminalBadgesDesc",
  },
  {
    id: "rich_media",
    titleKey: "experiments.richMedia",
    descKey: "experiments.richMediaDesc",
    flag: "rich_media",
  },
]

export function DialogExperiments() {
  const config = useConfig()
  const lang = () => config.data.language
  const app = useTuiApp()
  const newDesigns = useNewDesigns()
  const theme = useTheme()
  const toast = useToast()
  const [selected, setSelected] = createSignal<Experiment>()
  const [saving, setSaving] = createSignal(false)

  const enabled = (experiment: Experiment) =>
    experiment.path
      ? readPath(config.data, experiment.path) === true
      : experiment.flag
        ? flagEnabled(experiment.flag, config.data.experimental, app.channel)
        : (config.data.experimental?.[experiment.id] ?? experiment.default ?? false) === true

  const options = createMemo(() =>
    experiments.map((experiment) => ({
      title: t(lang(), experiment.titleKey),
      searchText: t(lang(), experiment.descKey),
      footer: enabled(experiment) ? t(lang(), "call.on") : t(lang(), "call.off"),
      // DialogSelect shows this under the list for the selected row (hover moves the selection).
      detail: t(lang(), experiment.descKey),
      value: experiment,
    })),
  )

  // All experiments are booleans, so either direction toggles.
  async function change(experiment = selected()) {
    if (saving()) return
    if (!experiment) return
    if (experiment.flag && flagState(experiment.flag, config.data.experimental, app.channel).source === "env")
      return toast.show({
        message: t(lang(), "experiments.envLocked", { title: t(lang(), experiment.titleKey) }),
        variant: "warning",
      })
    const next = !enabled(experiment)
    setSaving(true)
    await config
      .update((draft) => {
        if (experiment.path) {
          writePath(draft, experiment.path, next)
          return
        }
        if (!draft.experimental || typeof draft.experimental !== "object") draft.experimental = {}
        draft.experimental[experiment.id] = next
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title={t(lang(), "experiments.title")}
      options={options()}
      renderFilter={experiments.length > 0}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => void change(option.value)}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>{t(lang(), "experiments.none")}</text>
        </box>
      }
      footerHints={experiments.length > 0 && !newDesigns() ? [{ title: t(lang(), "settings.change"), label: "←/→" }] : []}
      bindings={
        experiments.length > 0
          ? [
              {
                bind: "left",
                title: t(lang(), "settings.previous"),
                group: "Experiments",
                run: () => void change(),
              },
              {
                bind: "right",
                title: t(lang(), "settings.next"),
                group: "Experiments",
                run: () => void change(),
              },
            ]
          : []
      }
    />
  )
}

function readPath(source: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (value, key) => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined),
    source,
  )
}

function writePath(target: Record<string, unknown>, path: readonly string[], value: unknown) {
  let parent: Record<string, unknown> = target
  for (const key of path.slice(0, -1)) {
    const next = parent[key]
    if (next && typeof next === "object" && !Array.isArray(next)) {
      parent = next as Record<string, unknown>
      continue
    }
    const created: Record<string, unknown> = {}
    parent[key] = created
    parent = created
  }
  const last = path.at(-1)
  if (last !== undefined) parent[last] = value
}
