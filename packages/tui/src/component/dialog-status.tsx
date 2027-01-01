import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout } from "../ui/dialog"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useRoute } from "../context/route"
import { useTuiApp } from "../context/runtime"
import { Keymap } from "../context/keymap"
import { contextUsage } from "../util/session"
import { Global } from "@opencode/util/global"
import { readdir } from "node:fs/promises"
import path from "node:path"
import { For, Match, Switch, Show, createMemo, createResource, createSignal } from "solid-js"
import { useConfig } from "../config"
import { t } from "../i18n"

export type StatusMode = "doctor" | "cost" | "memory"
const MODES: ReadonlyArray<{ id: StatusMode; labelKey: string }> = [
  { id: "doctor", labelKey: "status.doctor" },
  { id: "cost", labelKey: "status.cost" },
  { id: "memory", labelKey: "status.memory" },
]

export function DialogStatus(props: { mode?: StatusMode }) {
  const data = useData()
  const location = useLocation()
  const route = useRoute()
  const app = useTuiApp()
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = useTheme().surface("dialog")
  const [mode, setMode] = createSignal<StatusMode>(props.mode ?? "doctor")
  const mcp = createMemo(() => data.location.mcp.server.list() ?? [])
  const providers = createMemo(() => data.location.provider.list(location.ref) ?? [])
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])
  const modelCount = (providerID: string) => models().filter((model) => model.providerID === providerID).length
  const session = createMemo(() => (route.data.type === "session" ? data.session.get(route.data.sessionID) : undefined))
  const messages = createMemo(() => (session() ? data.session.message.list(session()!.id) : []))
  const usage = createMemo(() => {
    const info = session()
    if (!info) return
    return contextUsage(messages(), data.location.model.list(info.location), info.revert?.messageID, info.model ? { providerID: info.model.providerID, id: info.model.id } : undefined)
  })
  const cost = createMemo(() => (session() ? data.session.cost(session()!.id) : 0))
  const subagentCost = createMemo(() => {
    const info = session()
    if (!info || info.parentID) return 0
    return Math.max(0, cost() - (info.cost ?? 0))
  })
  const totals = createMemo(() => {
    const info = session()
    if (!info) return { input: 0, output: 0, reasoning: 0, read: 0, write: 0 }
    // Family scope, matching the cost readout above: subagent work runs in
    // separate sessions whose usage updates land via session.usage.updated,
    // and the columns are the authoritative ledger (they include compaction
    // and background spend that message-scoped sums would miss).
    const members = info.parentID ? [info.id] : data.session.family(info.id)
    const sum = { input: 0, output: 0, reasoning: 0, read: 0, write: 0 }
    for (const id of members) {
      const tokens = data.session.get(id)?.tokens
      if (!tokens) continue
      sum.input += tokens.input
      sum.output += tokens.output
      sum.reasoning += tokens.reasoning
      sum.read += tokens.cache.read
      sum.write += tokens.cache.write
    }
    return sum
  })
  const byModel = createMemo(() => {
    const map = new Map<string, { model: string; steps: number; tokens: number }>()
    for (const message of messages()) {
      if (message.type !== "assistant" || !message.tokens) continue
      const model = `${message.model.providerID}/${message.model.id}`
      const entry = map.get(model) ?? { model, steps: 0, tokens: 0 }
      entry.steps++
      entry.tokens +=
        message.tokens.input +
        message.tokens.output +
        message.tokens.reasoning +
        message.tokens.cache.read +
        message.tokens.cache.write
      map.set(model, entry)
    }
    return [...map.values()].toSorted((a, b) => b.tokens - a.tokens)
  })
  const memoryRoot = path.join(Global.Path.data, "files")
  const skillsRoot = path.join(Global.Path.config, "skills")
  const [memory] = createResource(async () => {
    const read = async (directory: string) => {
      const entries = await readdir(directory).catch(() => [])
      return { count: entries.length, names: entries.toSorted().slice(0, 6) }
    }
    return {
      memory: await read(path.join(memoryRoot, "memory")),
      projects: await read(path.join(memoryRoot, "memory", "projects")),
      docs: await read(path.join(memoryRoot, "docs")),
      scripts: await read(path.join(memoryRoot, "scripts")),
      skills: await read(skillsRoot),
    }
  })
  const color = (status: string) => {
    if (status === "connected") return theme.text.feedback.success.base
    if (status === "failed") return theme.text.feedback.error.base
    if (status === "needs_auth") return theme.text.feedback.warning.base
    return theme.text.muted
  }
  const cycle = (delta: number) => {
    const index = MODES.findIndex((item) => item.id === mode())
    setMode(MODES[(index + delta + MODES.length) % MODES.length]!.id)
  }
  const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      ...MODES.map((item, index) => ({
        bind: String(index + 1),
        title: t(lang(), item.labelKey),
        group: "Dialog",
        run: () => setMode(item.id),
      })),
      { bind: "tab,right", title: t(lang(), "status.nextView"), group: "Dialog", run: () => cycle(1) },
      { bind: "left", title: t(lang(), "status.prevView"), group: "Dialog", run: () => cycle(-1) },
    ],
  }))

  return (
    <DialogLayout header={<DialogHeader title={t(lang(), "status.title")} />}>
      <box flexDirection="row" gap={1}>
        <For each={MODES}>
          {(item) => (
            <box
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={mode() === item.id ? theme.background.action.primary.focused : undefined}
              onMouseUp={() => setMode(item.id)}
            >
              <text fg={mode() === item.id ? theme.text.action.primary.focused : theme.text.muted}>
                {t(lang(), item.labelKey)}
              </text>
            </box>
          )}
        </For>
        <text fg={theme.text.muted}>{t(lang(), "status.keysHint")}</text>
      </box>

      <Switch>
        <Match when={mode() === "doctor"}>
          <text fg={theme.text.base}>
            EVO{" "}
            <span style={{ fg: theme.text.muted }}>
              {app.version} · {app.channel}
            </span>
          </text>
          <Show when={usage()}>
            {(value) => (
              <text fg={theme.text.muted}>
                {t(lang(), "status.usage", { tokens: value().tokens.toLocaleString(), percent: value().percent ?? 0, money: money(cost()) })}
              </text>
            )}
          </Show>
          <Show when={providers().length > 0} fallback={<text fg={theme.text.base}>{t(lang(), "status.noProviders")}</text>}>
            <box>
              <text fg={theme.text.base}>
                {providers().length === 1 && models().length === 1
                  ? t(lang(), "status.providersModelsOne", { p: providers().length, m: models().length })
                  : t(lang(), "status.providersModelsMany", { p: providers().length, m: models().length })}
              </text>
              <For each={providers()}>
                {(provider) => (
                  <box flexDirection="row" gap={1}>
                    <text flexShrink={0} fg={theme.text.feedback.success.base}>
                      •
                    </text>
                    <text fg={theme.text.base}>
                      <b>{provider.name}</b>{" "}
                      <span style={{ fg: theme.text.muted }}>
                        {modelCount(provider.id) === 1 ? t(lang(), "status.modelsOne", { n: modelCount(provider.id) }) : t(lang(), "status.modelsMany", { n: modelCount(provider.id) })}
                      </span>
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Show>
          <Show when={mcp().length > 0} fallback={<text fg={theme.text.base}>{t(lang(), "status.noMcp")}</text>}>
            <box>
              <text fg={theme.text.base}>
                {mcp().length === 1 ? t(lang(), "status.mcpOne", { n: mcp().length }) : t(lang(), "status.mcpMany", { n: mcp().length })}
              </text>
              <For each={mcp()}>
                {(item) => (
                  <box flexDirection="row" gap={1}>
                    <text flexShrink={0} style={{ fg: color(item.status.status) }}>
                      •
                    </text>
                    <text fg={theme.text.base} wrapMode="word">
                      <b>{item.name}</b>{" "}
                      <span style={{ fg: theme.text.muted }}>
                        <Switch fallback={item.status.status}>
                          <Match when={item.status.status === "connected"}>{t(lang(), "status.connected")}</Match>
                          <Match when={item.status.status === "failed" && item.status}>{(value) => value().error}</Match>
                          <Match when={item.status.status === "disabled"}>{t(lang(), "status.disabledConfig")}</Match>
                          <Match when={item.status.status === "needs_auth" && item.status}>
                            {(value) => t(lang(), "status.needsAuth", { error: value().error })}
                          </Match>
                        </Switch>
                      </span>
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Match>

        <Match when={mode() === "cost"}>
          <Show when={session()} fallback={<text fg={theme.text.muted}>{t(lang(), "status.costNoSession")}</text>}>
            {(info) => (
              <box gap={1}>
                <box>
                  <text fg={theme.text.base}>
                    <b>{money(cost())}</b> <span style={{ fg: theme.text.muted }}>{t(lang(), "status.costTotal", { title: info().title ?? info().id })}</span>
                  </text>
                  <Show when={subagentCost() > 0}>
                    <text fg={theme.text.muted}>{t(lang(), "status.costSubagents", { money: money(subagentCost()) })}</text>
                  </Show>
                </box>
                <box>
                  <text fg={theme.text.base}>{t(lang(), "status.tokensHeader")}</text>
                  <text fg={theme.text.muted}>
                    {t(lang(), "status.tokensLine", {
                      in: totals().input.toLocaleString(),
                      out: totals().output.toLocaleString(),
                      reasoning: totals().reasoning.toLocaleString(),
                      read: totals().read.toLocaleString(),
                      write: totals().write.toLocaleString(),
                    })}
                  </text>
                </box>
                <Show when={byModel().length > 0}>
                  <box>
                    <text fg={theme.text.base}>{t(lang(), "status.byModel")}</text>
                    <For each={byModel()}>
                      {(item) => (
                        <text fg={theme.text.muted}>
                          {item.model} · {item.steps === 1 ? t(lang(), "status.stepsOne", { n: item.steps }) : t(lang(), "status.stepsMany", { n: item.steps })} ·{" "}
                          {t(lang(), "status.tokensCount", { n: item.tokens.toLocaleString() })}
                        </text>
                      )}
                    </For>
                  </box>
                </Show>
              </box>
            )}
          </Show>
        </Match>

        <Match when={mode() === "memory"}>
          <text fg={theme.text.base}>
            {t(lang(), "status.memoryWorkspace")} <span style={{ fg: theme.text.muted }}>{memoryRoot}</span>
          </text>
          <Show when={memory()} fallback={<text fg={theme.text.muted}>{t(lang(), "status.reading")}</text>}>
            {(value) => (
              <box gap={1}>
                <For
                  each={[
                    ["status.secMemory", value().memory],
                    ["status.secProjects", value().projects],
                    ["status.secDocs", value().docs],
                    ["status.secScripts", value().scripts],
                  ] as const}
                >
                  {([label, section]) => (
                    <box>
                      <text fg={theme.text.base}>
                        {t(lang(), label)} <span style={{ fg: theme.text.muted }}>{t(lang(), "status.entries", { n: section.count })}</span>
                      </text>
                      <text fg={theme.text.muted} wrapMode="word">
                        {section.names.join(" · ") || t(lang(), "status.empty")}
                      </text>
                    </box>
                  )}
                </For>
                <box>
                  <text fg={theme.text.base}>
                    {t(lang(), "status.skills")} <span style={{ fg: theme.text.muted }}>{skillsRoot}</span>
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    {memory()!.skills.names.join(" · ") || t(lang(), "status.noneInstalled")}
                  </text>
                </box>
              </box>
            )}
          </Show>
        </Match>
      </Switch>
    </DialogLayout>
  )
}
