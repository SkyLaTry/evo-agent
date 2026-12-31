import type { JobInfo, ModelInfo, SessionMessageInfo } from "@opencode/client"
import { lastAssistantWithUsage } from "@opencode/client/solid"
import { SessionTurn } from "@opencode/util/session-turn"
import { Locale } from "./locale"

type SessionNode = {
  id: string
  parentID?: string | null
}

export function sessionFamily<T extends SessionNode>(sessions: readonly T[], sessionID: string) {
  const byID = new Map(sessions.map((session) => [session.id, session]))
  const current = byID.get(sessionID)
  if (!current) return []

  const children = new Map<string, T[]>()
  sessions.forEach((session) => {
    if (!session.parentID) return
    const group = children.get(session.parentID)
    if (group) group.push(session)
    else children.set(session.parentID, [session])
  })

  function root(session: T): T {
    const parent = session.parentID ? byID.get(session.parentID) : undefined
    return parent ? root(parent) : session
  }

  function walk(parentID: string, ancestors: boolean[]): Array<{ session: T; prefix: string }> {
    const group = children.get(parentID) ?? []
    return group.flatMap((session, index) => {
      const last = index === group.length - 1
      const prefix =
        ancestors.length === 0
          ? ""
          : ancestors
              .slice(1)
              .map((ancestor) => (ancestor ? "   " : "│  "))
              .join("") + (last ? "└─ " : "├─ ")
      return [{ session, prefix }, ...walk(session.id, [...ancestors, last])]
    })
  }

  return walk(root(current).id, [])
}

export function contextUsage(
  messages: ReadonlyArray<SessionMessageInfo>,
  models: ReadonlyArray<ModelInfo> | undefined,
  boundary?: string,
  // The model the session currently selects: the window the tokens would fill
  // now. Without it the percent stays pinned to the model that produced the
  // last step, so switching models never moves the readout.
  current?: { readonly providerID: string; readonly id: string },
) {
  const last = lastAssistantWithUsage(messages, boundary)
  if (!last) return
  const tokens =
    last.tokens.input + last.tokens.output + last.tokens.reasoning + last.tokens.cache.read + last.tokens.cache.write
  if (tokens <= 0) return
  const model =
    (current && models?.find((model) => model.providerID === current.providerID && model.id === current.id)) ??
    models?.find((model) => model.providerID === last.model.providerID && model.id === last.model.id)
  const promptTokens =
    Math.max(0, last.tokens.input) + Math.max(0, last.tokens.cache.read) + Math.max(0, last.tokens.cache.write)
  const hasCacheSupport =
    last.tokens.cache.read > 0 ||
    last.tokens.cache.write > 0 ||
    messages.some(
      (message) =>
        message.type === "assistant" && ((message.tokens?.cache.read ?? 0) > 0 || (message.tokens?.cache.write ?? 0) > 0),
    ) ||
    Boolean(model?.cost?.some((tier) => tier.cache.read > 0 || tier.cache.write > 0))
  const cacheHitPercent = hasCacheSupport ? SessionTurn.cacheHitPercent(last.tokens) : undefined
  // A model entry may arrive without its limit (a partial catalog row); the
  // readouts degrade to token counts only instead of throwing on it.
  const contextWindow = model?.limit?.context
  return {
    tokens,
    percent: contextWindow ? Math.round((tokens / contextWindow) * 100) : undefined,
    // The raw window behind `percent`, so hover details can show the exact
    // `current / max` instead of only the rounded percentage.
    contextWindow,
    promptTokens,
    cacheRead: Math.max(0, last.tokens.cache.read),
    cacheHitPercent,
    coldStart: hasCacheSupport && promptTokens > 0 && last.tokens.cache.read <= 0,
  }
}

/**
 * `contextUsage` plus the output of a step still streaming. Provider usage is
 * recorded only when a step ends, so the in-flight step's estimated output
 * (from its streamed content) is added to the last settled step's total —
 * the same snapshot-plus-in-flight reading the EVO tray shows on hover.
 */
export function liveContextUsage(
  messages: ReadonlyArray<SessionMessageInfo>,
  models: ReadonlyArray<ModelInfo> | undefined,
  boundary?: string,
  current?: { readonly providerID: string; readonly id: string },
) {
  const base = contextUsage(messages, models, boundary, current)
  const end = boundary ? messages.findIndex((message) => message.id === boundary) : messages.length
  if (end === -1) return base
  const last = messages.findLast((message, index) => message.type === "assistant" && index < end)
  if (
    !last?.time ||
    ("streamed" in last.time && last.time.streamed !== undefined) ||
    ("completed" in last.time && last.time.completed !== undefined)
  )
    return base
  const inFlight = SessionTurn.estimateLiveTokens(last)
  if (inFlight <= 0) return base
  if (!base) {
    const model =
      current && models?.find((model) => model.providerID === current.providerID && model.id === current.id)
    const contextWindow = model?.limit?.context
    if (!contextWindow) return undefined
    return {
      tokens: inFlight,
      percent: Math.round((inFlight / contextWindow) * 100),
      contextWindow,
      promptTokens: 0,
      cacheRead: 0,
      cacheHitPercent: undefined,
      coldStart: false,
    }
  }
  return {
    ...base,
    tokens: base.tokens + inFlight,
    percent: base.contextWindow ? Math.round(((base.tokens + inFlight) / base.contextWindow) * 100) : undefined,
  }
}

export function formatContextUsage(tokens: number, percent?: number, contextWindow?: number) {
  const value = Locale.number(tokens)
  if (contextWindow !== undefined) {
    return percent === undefined
      ? `${value} / ${Locale.number(contextWindow)}`
      : `${value} / ${Locale.number(contextWindow)} (${percent}%)`
  }
  return percent === undefined ? value : `${value} (${percent}%)`
}

// Running jobs in a session's tree. A subagent job belongs to the child it runs.
export function ownedJobs(jobs: readonly JobInfo[], sessionID: string, parentID: (id: string) => string | undefined) {
  return jobs.filter((job) => {
    const seen = new Set<string>()
    let current: string | undefined = job.kind === "subagent" ? job.childSessionID : job.sessionID
    while (current && !seen.has(current)) {
      if (current === sessionID) return true
      seen.add(current)
      // A subagent job runs in the direct child of the session that started it.
      current =
        parentID(current) ?? (job.kind === "subagent" && current === job.childSessionID ? job.sessionID : undefined)
    }
    return false
  })
}

// A script moved to the background ends its execute call with the job's id; its first line of code names it.
export function scriptLabel(messages: readonly SessionMessageInfo[], job: JobInfo) {
  const code = messages
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .flatMap((part) =>
      part.type === "tool" &&
      part.name === "execute" &&
      part.state.status === "completed" &&
      part.state.metadata?.jobID === job.id &&
      typeof part.state.input.code === "string"
        ? [part.state.input.code]
        : [],
    )
    .at(-1)
  const line = code
    ?.split("\n")
    .map((item) => item.trim())
    .find((item) => item.length > 0)
  return line ?? job.title ?? "Script"
}

type ListedJob = Extract<JobInfo, { kind: "codemode" | "image" | "video" }>

// Subagents and shells have their own tabs.
export function listedJobs(jobs: readonly JobInfo[], sessionID: string) {
  return jobs.filter(
    (job): job is ListedJob =>
      job.sessionID === sessionID && (job.kind === "codemode" || job.kind === "image" || job.kind === "video"),
  )
}

// What a listed job's row says: what it is, what it runs or the file it makes, and the model when the job names one.
export function jobLabel(messages: readonly SessionMessageInfo[], job: ListedJob) {
  if (job.kind === "codemode") return { kind: "Script", title: scriptLabel(messages, job) }
  // The path may come from another machine, so either separator ends the directory.
  const title = job.path.split(/[\\/]/).at(-1) || job.path
  if (job.kind === "image") return { kind: "Image", title, detail: job.model }
  return { kind: "Video", title }
}

// A job's progress as its row shows it: the share done when the job reports one, else the step it names.
export function jobProgress(progress: JobInfo["progress"]) {
  if (progress?.progress === undefined) return progress?.message ?? progress?.phase
  const share = progress.total ? progress.progress / progress.total : progress.progress
  return `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`
}
