import type { JobInfo } from "@opencode/client"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useData } from "../context/data"
import { useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useRoute } from "../context/route"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { jobProgress } from "../util/session"
import { Locale } from "../util/locale"
import { useConfig } from "../config"
import { t } from "../i18n"

/** Live workflow tree of the session's background jobs, with subagent children nested under their caller. */
export function DialogJobs(props: { sessionID: string }) {
  const data = useData()
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const route = useRoute()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const [now, setNow] = createSignal(Date.now())
  const rootTitle = createMemo(() => data.session.get(props.sessionID)?.title ?? props.sessionID)
  // A workflow is the job tree under this session: subagent jobs own the jobs of their child sessions.
  const nodes = createMemo(() => {
    const result: Array<{ job: JobInfo; prefix: string; depth: number }> = []
    const seen = new Set<string>()
    const walk = (sessionID: string, ancestors: boolean[], depth: number) => {
      if (seen.has(sessionID) || result.length >= 40) return
      seen.add(sessionID)
      const jobs = data.job
        .list(sessionID)
        .filter((job) => job.sessionID === sessionID)
        .toSorted(
          (a, b) =>
            Number(b.status === "running") - Number(a.status === "running") || b.time.started - a.time.started,
        )
      jobs.forEach((job, index) => {
        const last = index === jobs.length - 1
        const prefix =
          depth === 0
            ? ""
            : ancestors
                .slice(1)
                .map((ancestor) => (ancestor ? "   " : "│  "))
                .join("") + (last ? "└─ " : "├─ ")
        result.push({ job, prefix, depth })
        if (job.kind === "subagent") walk(job.childSessionID, [...ancestors, last], depth + 1)
      })
    }
    walk(props.sessionID, [], 0)
    return result
  })
  const jobs = createMemo(() => nodes().map((node) => node.job))
  createEffect(() => {
    if (!jobs().some((job) => job.status === "running")) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  const owner = (job: JobInfo) => data.session.get(job.sessionID)?.title ?? job.sessionID
  const title = (job: JobInfo) => {
    if (job.kind === "subagent") return `${Locale.titlecase(job.agent)} · ${job.description}`
    if (job.kind === "shell") return `Shell · ${job.command}`
    return `${job.kind === "codemode" ? "Script" : Locale.titlecase(job.kind)} · ${job.title ?? job.id}`
  }
  const footer = (job: JobInfo, depth: number) =>
    [
      job.status,
      job.status === "running" ? Locale.duration(Math.max(0, now() - job.time.started)) : undefined,
      jobProgress(job.progress),
      job.progress?.message,
      depth > 0 ? owner(job) : undefined,
    ]
      .filter((item, index, list): item is string => Boolean(item) && list.indexOf(item) === index)
      .join(" · ")
  const target = (job: JobInfo) => (job.kind === "subagent" ? job.childSessionID : job.sessionID)

  return (
    <DialogSelect
      title={t(lang(), "jobs.title")}
      description={nodes().length === 1
        ? t(lang(), "jobs.descOne", { n: nodes().length, r: nodes().filter(({ job }) => job.status === "running").length, a: new Set(nodes().map(({ job }) => job.sessionID)).size })
        : t(lang(), "jobs.descMany", { n: nodes().length, r: nodes().filter(({ job }) => job.status === "running").length, a: new Set(nodes().map(({ job }) => job.sessionID)).size })}
      searchInTitle
      titlePlaceholder={t(lang(), "jobs.search")}
      options={nodes().map(({ job, prefix, depth }) => ({
        title: `${prefix}${title(job)}`,
        value: job,
        category: rootTitle(),
        footer: footer(job, depth),
      }))}
      onSelect={(option) => {
        const job = option.value
        dialog.clear()
        route.navigate({ type: "session", sessionID: target(job) })
      }}
      emptyView={
        <box paddingLeft={2} paddingRight={2}>
          <text fg={theme.text.muted}>
            {t(lang(), "jobs.none")}{dimensions().width < 20 ? "" : t(lang(), "jobs.noneScope")}
          </text>
        </box>
      }
    />
  )
}
