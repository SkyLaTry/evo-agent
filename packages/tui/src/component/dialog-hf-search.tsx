import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useRenderer } from "@opentui/solid"
import { useTheme } from "../context/theme"
import { useConfig } from "../config"
import { useLocal } from "../context/local"
import { Dialog, DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { t } from "../i18n"
import { Spinner } from "./spinner"
import {
  type DownloadHandle,
  type DownloadProgress,
  type HostHardware,
  type LocalModelSpec,
  type RunLevel,
  downloadLocalModel,
  findYsrModelId,
  formatGb,
  hardwareVerdict,
  partStem,
  readHardware,
  warmupYsrEngine,
  ysrModelsDir,
  ysrRunning,
} from "../util/local-models"
import { type HfModelFamily, type HfSearchResult, familySpec, searchHuggingFace } from "../util/huggingface"

/**
 * Hugging Face model search for the picker: any free GGUF model, with its
 * creator, exact size and a live runnability badge computed on this machine.
 * Picking a family downloads it into the Yodia Smart Router store (sha256
 * verified), where the router's catalog scan registers it; the model is then
 * selected and warmed up in place.
 *
 * Used from the model picker (connected and free lists) and from the
 * first-launch gate's local view.
 */
export function DialogHfSearch(props: { onBack?: () => void; onClose?: () => void }) {
  const dialog = useDialog()
  const theme = useTheme()
  const config = useConfig().data
  const renderer = useRenderer()
  const lang = () => config.language

  const [query, setQuery] = createSignal("")
  const [results, setResults] = createSignal<{ state: "idle" | "loading" | "ready" | "failed"; items: HfSearchResult[] }>({
    state: "idle",
    items: [],
  })
  const [repo, setRepo] = createSignal<HfSearchResult | undefined>(undefined)
  const [hardware, setHardware] = createSignal<HostHardware | undefined>(undefined)

  // Debounced network search; results from a stale query never land. The
  // effect pauses while a repo's file list is open, so browsing files never
  // fires a search.
  createEffect(() => {
    if (repo()) return
    const value = query().trim()
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    if (!value) {
      setResults({ state: "idle", items: [] })
      return
    }
    setResults((current) => ({ state: "loading", items: current.items }))
    const timer = renderer.clock.setTimeout(() => {
      void searchHuggingFace(value, controller.signal).then(
        (items) => {
          if (controller.signal.aborted) return
          // The row badges need live hardware; probe when the results land
          // (off the first paint), so sizes and runnability agree with the
          // file view that opens from them.
          setHardware(readHardware(ysrModelsDir()))
          setResults({ state: "ready", items })
        },
        () => {
          if (!controller.signal.aborted) setResults({ state: "failed", items: [] })
        },
      )
    }, 350)
    onCleanup(() => renderer.clock.clearTimeout(timer))
  })

  const badgeColor = (level: RunLevel) => {
    if (level === "will") return theme.text.feedback.success.base
    if (level === "likely") return theme.text.base
    if (level === "slow") return theme.text.feedback.warning.base
    return theme.text.feedback.error.base
  }
  const badgeText = (level: RunLevel) =>
    t(lang(), level === "will" ? "firstLaunch.badge.will" : level === "likely" ? "firstLaunch.badge.likely" : level === "slow" ? "firstLaunch.badge.slow" : "firstLaunch.badge.no")
  const emptyHardware: HostHardware = { vramFreeBytes: undefined, ramAvailableBytes: undefined, diskFreeBytes: undefined }
  const verdictOf = (bytes: number): RunLevel => hardwareVerdict(bytes, hardware() ?? emptyHardware)

  const startDownload = (result: HfSearchResult, family: HfModelFamily) => {
    const spec = familySpec(result.id, family)
    dialog.replace(() => (
      <HfDownload
        spec={spec}
        onClose={props.onClose ?? dialog.clear}
        onBack={() => dialog.replace(() => <DialogHfSearch onBack={props.onBack} onClose={props.onClose} />)}
      />
    ))
  }

  const options = createMemo(() => {
    const current = repo()
    if (current) {
      return current.families.map((family) => {
        const level = verdictOf(family.totalBytes)
        return {
          value: family,
          title: family.stem,
          description: family.parts.length > 1 ? t(lang(), "hf.files.parts", { count: String(family.parts.length) }) : undefined,
          // A "won't run" family stays visible with its badge — downloading it
          // is the user's informed call; the badge already says what fits.
          footer: `${formatGb(family.totalBytes)} · ${badgeText(level)}`,
          footerColor: badgeColor(level),
          onSelect: () => startDownload(current, family),
        }
      })
    }
    return results().items.map((item) => {
      const representative = item.representative
      return {
        value: item,
        title: item.id,
        description: t(lang(), "hf.downloads", { count: String(item.downloads) }),
        footer: !item.treeLoaded
          ? t(lang(), "hf.treeFailed")
          : representative
            ? `${formatGb(representative.totalBytes)} · ${badgeText(verdictOf(representative.totalBytes))}`
            : t(lang(), "hf.noFiles"),
        footerColor: representative ? badgeColor(verdictOf(representative.totalBytes)) : undefined,
        onSelect: () => {
          // Hardware is read when a repo opens, never on the first paint.
          setHardware(readHardware(ysrModelsDir()))
          setRepo(item)
        },
      }
    })
  })

  // The empty state covers both "list empty" and "query has no matches" —
  // with a network search both mean "nothing came back (yet)".
  const emptyContent = () => (
    <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
      <Spinner>
        {repo()
          ? t(lang(), "hf.noFiles")
          : results().state === "loading"
            ? t(lang(), "hf.loading")
            : results().state === "failed"
              ? t(lang(), "hf.failed")
              : results().state === "idle"
                ? t(lang(), "hf.idle")
                : t(lang(), "hf.empty")}
      </Spinner>
    </box>
  )

  return (
    <DialogSelect<HfSearchResult | HfModelFamily>
      title={repo() ? `${t(lang(), "hf.files.title")} — ${repo()!.id}` : t(lang(), "hf.title")}
      description={repo() ? t(lang(), "hf.files.description") : t(lang(), "hf.description")}
      titlePlaceholder={t(lang(), "hf.searchPlaceholder")}
      options={options()}
      actions={[
        {
          command: "model.dialog.hfBack",
          title: t(lang(), "hf.back"),
          selection: "none",
          onTrigger: () => {
            if (repo()) setRepo(undefined)
            else if (props.onBack) props.onBack()
            else dialog.clear()
          },
        },
      ]}
      onFilter={setQuery}
      emptyView={emptyContent()}
      noMatchView={emptyContent()}
      flat={true}
      skipFilter={true}
    />
  )
}

/**
 * Download progress for one Hugging Face family; mirrors the first-launch
 * download step. Escape while running cancels (the note stays on screen);
 * after a finished download the model is selected and warmed up in place.
 */
function HfDownload(props: { spec: LocalModelSpec; onClose: () => void; onBack: () => void }) {
  const theme = useTheme()
  const config = useConfig().data
  const local = useLocal()
  const lang = () => config.language
  const [progress, setProgress] = createSignal<DownloadProgress | undefined>(undefined)
  const [state, setState] = createSignal<"running" | "done" | "failed">("running")
  const [note, setNote] = createSignal<string | undefined>(undefined)
  let handle: DownloadHandle | undefined
  let cancelled = false

  const start = () => {
    cancelled = false
    setState("running")
    setNote(undefined)
    handle = downloadLocalModel(props.spec, setProgress)
    void handle.promise.then(
      () => {
        setState("done")
        // The router's catalog scan registers the file; select + warm it up.
        void (async () => {
          if (!(await ysrRunning())) return
          const id = await findYsrModelId(props.spec.parts.map((part) => partStem(part.url)))
          if (!id) return
          local.model.set({ providerID: "yodia-smart-router", modelID: id })
          void warmupYsrEngine(id)
        })()
      },
      (error: unknown) => {
        if (cancelled) return
        setState("failed")
        setNote(error instanceof Error ? error.message : String(error))
      },
    )
  }
  start()

  const cancel = () => {
    cancelled = true
    handle?.cancel()
    setState("failed")
    setNote(t(lang(), "firstLaunch.download.cancelled"))
  }

  const escape = () => {
    if (state() === "running") {
      cancel()
      return
    }
    props.onBack()
  }

  const progressText = (): string => {
    const current = progress()
    if (!current) return "…"
    const fraction = current.bytesTotal > 0 ? current.bytesDone / current.bytesTotal : 0
    const filled = Math.round(fraction * 24)
    const bar = "█".repeat(filled) + "░".repeat(Math.max(0, 24 - filled))
    const speed = current.bytesPerSecond > 0 ? ` · ${(current.bytesPerSecond / 1e6).toFixed(0)} MB/s` : ""
    const part = current.partCount > 1 ? ` · ${t(lang(), "firstLaunch.download.part", { index: String(current.partIndex), count: String(current.partCount) })}` : ""
    return `[${bar}] ${Math.round(fraction * 100)}% · ${formatGb(current.bytesDone)} / ${formatGb(current.bytesTotal)}${speed}${part}`
  }

  return (
    <Dialog onClose={escape} fit>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text.base}>
          <b>
            {t(lang(), "firstLaunch.downloading.title")}: {props.spec.name}
          </b>
        </text>
        <text fg={theme.text.base} wrapMode="none">
          {progressText()}
        </text>
        <Show when={note()}>
          <text
            fg={state() === "failed" ? theme.text.feedback.error.base : theme.text.feedback.warning.base}
            wrapMode="word"
          >
            {note()}
          </text>
        </Show>
        <box flexDirection="row" gap={3}>
          <Show when={state() === "running"}>
            <text fg={theme.text.action.primary.focused} onMouseUp={cancel}>
              {t(lang(), "firstLaunch.download.cancel")}
            </text>
          </Show>
          <Show when={state() === "failed"}>
            <text fg={theme.text.action.primary.focused} onMouseUp={start}>
              {t(lang(), "firstLaunch.download.retry")}
            </text>
          </Show>
          <Show when={state() !== "running"}>
            <text fg={theme.text.action.primary.focused} onMouseUp={state() === "done" ? props.onClose : props.onBack}>
              {state() === "done" ? t(lang(), "firstLaunch.done") : t(lang(), "hf.back")}
            </text>
          </Show>
        </box>
      </box>
    </Dialog>
  )
}