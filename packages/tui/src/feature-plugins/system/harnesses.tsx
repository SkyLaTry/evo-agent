import { AgentHarness } from "@opencode/schema/agent-harness"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createSignal, For, Show, onMount } from "solid-js"
import { readCentralConfig, updateCentralConfig } from "../../config/central-config"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { useTheme } from "../../context/theme"
import { useToast } from "../../ui/toast"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { useDialog } from "../../ui/dialog"
import { SidebarHeading } from "../sidebar/section"
import { useConfig } from "../../config"
import { t } from "../../i18n"

function readEnabled(): Record<string, boolean> {
  const harnesses = readCentralConfig()?.harnesses
  if (!harnesses || typeof harnesses !== "object") return {}
  const out: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(harnesses as Record<string, unknown>)) {
    if (typeof value === "boolean") out[key] = value
    else if (value && typeof value === "object" && typeof (value as { enabled?: unknown }).enabled === "boolean")
      out[key] = (value as { enabled: boolean }).enabled
  }
  return out
}

// Preserve struct opt-ins ({ enabled, name?, prompt? }): toggling flips only
// `enabled`, so /agents' custom name/prompt and Disabled state survive.
function writeEnabled(id: string, enabled: boolean) {
  const current = { ...(readCentralConfig()?.harnesses ?? {}) } as Record<string, unknown>
  const previous = current[id]
  current[id] =
    previous && typeof previous === "object" && !Array.isArray(previous)
      ? { ...(previous as Record<string, unknown>), enabled }
      : enabled
  updateCentralConfig("harnesses", current)
}

function present(definition: AgentHarness.Definition) {
  return definition.bins.some((bin) => Bun.which(bin) !== null)
}

const A0_IMAGE = "agent0ai/agent-zero"
const A0_CONTAINER = "evo-agent-zero"
const A0_PORT = 5080

/** Agent Zero runs in Docker; this tracks what `/harnesses` found on the machine. */
type AgentZeroState = { docker: boolean; installed: boolean; running: boolean; busy: boolean }

async function runCommand(argv: string[]): Promise<{ ok: boolean; text: string }> {
  try {
    const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" })
    const text = await new Response(proc.stdout as unknown as Blob).text()
    const code = await proc.exited
    return { ok: code === 0, text }
  } catch {
    return { ok: false, text: "" }
  }
}

async function probeAgentZero(): Promise<AgentZeroState> {
  const docker = Bun.which("docker") !== null && (await runCommand(["docker", "info", "--format", "{{.ServerVersion}}"])).ok
  if (!docker) return { docker, installed: false, running: false, busy: false }
  const inspect = await runCommand(["docker", "inspect", "--format", "{{.State.Running}}", A0_CONTAINER])
  if (inspect.ok) {
    return { docker, installed: true, running: inspect.text.trim() === "true", busy: false }
  }
  // A container under another name running the image counts as installed too.
  const byImage = await runCommand(["docker", "ps", "-a", "--filter", `ancestor=${A0_IMAGE}`, "--format", "{{.Names}}"])
  return { docker, installed: byImage.ok && byImage.text.trim().length > 0, running: false, busy: false }
}

/** Poll the web UI until it answers (any HTTP status) or the deadline passes. */
async function waitForAgentZero(deadlineMs = 120_000): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${A0_PORT}/api/settings_get`, { signal: AbortSignal.timeout(3_000) })
      if (response.status > 0) return true
    } catch {
      // Not up yet.
    }
    await Bun.sleep(2_000)
  }
  return false
}

/** The names of running Agent Zero containers (any name), or empty. */
async function runningAgentZeroContainers(): Promise<string[]> {
  const result = await runCommand([
    "docker",
    "ps",
    "--filter",
    `ancestor=${A0_IMAGE}`,
    "--format",
    "{{.Names}}",
  ])
  return result.ok && result.text.trim() ? result.text.trim().split(/\s+/).filter(Boolean) : []
}

type A0Result = { ok: boolean; key?: string; params?: Record<string, string | number> }

async function startAgentZero(): Promise<A0Result> {
  // An already-running container (under any name) serves the endpoint; reuse
  // it instead of failing on the shared port or starting a duplicate.
  if ((await runningAgentZeroContainers()).length > 0) return { ok: true, key: "harnesses.a0AlreadyUp" }
  const pull = await runCommand(["docker", "pull", A0_IMAGE])
  if (!pull.ok) return { ok: false, key: "harnesses.a0PullFailed", params: { image: A0_IMAGE } }
  const run = await runCommand([
    "docker",
    "run",
    "-d",
    "--name",
    A0_CONTAINER,
    "--restart",
    "unless-stopped",
    "-p",
    `127.0.0.1:${A0_PORT}:80`,
    "-v",
    "a0_usr:/a0/usr",
    A0_IMAGE,
  ])
  if (!run.ok) return { ok: false, key: "harnesses.a0RunFailed" }
  return { ok: await waitForAgentZero(), key: "harnesses.a0Up" }
}

async function updateAgentZero(): Promise<A0Result> {
  // Stop, recreate on the newest image, and start again; the a0_usr volume
  // keeps settings and work. `docker rm` without -v never deletes the volume.
  await runCommand(["docker", "stop", A0_CONTAINER])
  await runCommand(["docker", "rm", A0_CONTAINER])
  return startAgentZero()
}

/** Safely stop every Agent Zero container; never removes the a0_usr volume. */
async function stopAgentZero(): Promise<A0Result> {
  const ids = await runCommand(["docker", "ps", "-a", "--filter", `ancestor=${A0_IMAGE}`, "--format", "{{.ID}}"])
  const targets = ids.ok && ids.text.trim() ? ids.text.trim().split(/\s+/).filter(Boolean) : []
  if (targets.length === 0) {
    const named = await runCommand(["docker", "stop", A0_CONTAINER])
    return named.ok ? { ok: true, key: "harnesses.a0Stopped" } : { ok: false, key: "harnesses.a0NoContainer" }
  }
  const stopped = await runCommand(["docker", "stop", ...targets])
  return stopped.ok ? { ok: true, key: "harnesses.a0Stopped" } : { ok: false, key: "harnesses.a0StopFailed" }
}

/** Stop and remove every Agent Zero container; never removes the a0_usr volume. */
async function removeAgentZero(): Promise<A0Result> {
  const ids = await runCommand(["docker", "ps", "-a", "--filter", `ancestor=${A0_IMAGE}`, "--format", "{{.ID}}"])
  const targets = ids.ok && ids.text.trim() ? ids.text.trim().split(/\s+/).filter(Boolean) : []
  if (targets.length === 0) {
    const named = await runCommand(["docker", "rm", "-f", A0_CONTAINER])
    return named.ok
      ? { ok: true, key: "harnesses.a0Removed" }
      : { ok: false, key: "harnesses.a0NoContainer" }
  }
  const removed = await runCommand(["docker", "rm", "-f", ...targets])
  return removed.ok
    ? { ok: true, key: "harnesses.a0RemovedPlural" }
    : { ok: false, key: "harnesses.a0RmFailed" }
}

function HarnessPage(props: { context: Plugin.Context; onClose: () => void }) {
  const theme = useTheme()
  const toast = useToast()
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const config = useConfig()
  const lang = () => config.data.language
  const a0msg = (r: A0Result) => (r.key ? t(lang(), r.key, r.params) : "")
  const [enabled, setEnabled] = createSignal(readEnabled())
  const [selected, setSelected] = createSignal(0)
  const [a0, setA0] = createSignal<AgentZeroState>({ docker: false, installed: false, running: false, busy: false })
  onMount(() => {
    probeAgentZero().then(setA0)
  })
  const refreshA0 = async () => {
    const next = await probeAgentZero()
    setA0(next)
    return next
  }
  // Agent Zero runs in Docker, not on PATH, so it is handled here rather than
  // by the generic toggle: probe Docker, offer to download, then enable.
  const handleAgentZero = () => {
    if (a0().busy) return
    if (!a0().docker) {
      toast.show({ message: t(lang(), "harnesses.dockerMissing"), variant: "error" })
      return
    }
    if (enabled()["agent-0"]) {
      try {
        writeEnabled("agent-0", false)
      } catch (error) {
        toast.error(error)
        return
      }
      setEnabled(readEnabled())
      toast.show({ message: t(lang(), "harnesses.a0DisabledToast"), variant: "success" })
      return
    }
    if (!a0().installed) {
      dialog.replace(() => (
        <DialogConfirm
          title={t(lang(), "harnesses.a0DownloadTitle")}
          message={t(lang(), "harnesses.a0DownloadMessage", { image: A0_IMAGE, port: A0_PORT })}
          onCancel={() => dialog.clear()}
          onConfirm={() => void downloadStartA0()}
        />
      ))
      return
    }
    if (!a0().running) {
      dialog.replace(() => (
        <DialogConfirm
          title={t(lang(), "harnesses.a0StartTitle")}
          message={t(lang(), "harnesses.a0StartMessage", { port: A0_PORT })}
          onCancel={() => dialog.clear()}
          onConfirm={() => void downloadStartA0()}
        />
      ))
      return
    }
    try {
      writeEnabled("agent-0", true)
    } catch (error) {
      toast.error(error)
      return
    }
    setEnabled(readEnabled())
    toast.show({ message: t(lang(), "harnesses.a0Enabled"), variant: "success" })
  }
  const downloadStartA0 = async () => {
    if (a0().busy) return
    setA0({ ...a0(), busy: true })
    toast.show({ message: t(lang(), "harnesses.a0Downloading"), variant: "success" })
    const result = await startAgentZero()
    const next = await refreshA0()
    setA0({ ...next, busy: false })
    if (!result.ok) {
      toast.show({ message: a0msg(result), variant: "error" })
      return
    }
    if (next.installed) {
      try {
        writeEnabled("agent-0", true)
        setEnabled(readEnabled())
      } catch (error) {
        toast.error(error)
      }
    }
    toast.show({ message: t(lang(), "harnesses.a0UpEnabled"), variant: "success" })
  }
  const stopA0 = async () => {
    if (a0().busy) return
    setA0({ ...a0(), busy: true })
    const result = await stopAgentZero()
    const next = await refreshA0()
    setA0({ ...next, busy: false })
    toast.show({ message: a0msg(result), variant: result.ok ? "success" : "error" })
  }
  const updateA0 = async () => {
    if (a0().busy) return
    setA0({ ...a0(), busy: true })
    toast.show({ message: t(lang(), "harnesses.a0Updating"), variant: "success" })
    const result = await updateAgentZero()
    const next = await refreshA0()
    setA0({ ...next, busy: false })
    toast.show({ message: result.ok ? t(lang(), "harnesses.a0Updated") : a0msg(result), variant: result.ok ? "success" : "error" })
  }
  const removeA0 = async () => {
    if (a0().busy) return
    setA0({ ...a0(), busy: true })
    const result = await removeAgentZero()
    const next = await refreshA0()
    setA0({ ...next, busy: false })
    toast.show({ message: a0msg(result), variant: result.ok ? "success" : "error" })
  }
  const toggle = (id: string, label: string, runnable: boolean) => {
    if (!runnable) {
      toast.show({ message: t(lang(), "harnesses.noContract", { label }), variant: "error" })
      return
    }
    const next = !(enabled()[id] ?? false)
    try {
      writeEnabled(id, next)
    } catch (error) {
      toast.error(error)
      return
    }
    setEnabled(readEnabled())
    toast.show({
      message: next ? t(lang(), "harnesses.labelEnabled", { label }) : t(lang(), "harnesses.labelRemoved", { label }),
      variant: "success",
    })
  }
  const move = (delta: number) =>
    setSelected((value) => (value + delta + AgentHarness.Definitions.length) % AgentHarness.Definitions.length)
  const toggleSelected = () => {
    const definition = AgentHarness.Definitions[selected()]
    if (!definition) return
    if (definition.id === "agent-0") {
      handleAgentZero()
      return
    }
    toggle(definition.id, definition.label, definition.contract !== undefined)
  }
  props.context.keymap.layer(() => ({
    commands: [
      { bind: "escape", title: t(lang(), "harnesses.keyBack"), run: props.onClose },
      { bind: "up", title: t(lang(), "harnesses.keyPrev"), group: "Harnesses", run: () => move(-1) },
      { bind: "down", title: t(lang(), "harnesses.keyNext"), group: "Harnesses", run: () => move(1) },
      { bind: "return", title: t(lang(), "harnesses.keyToggle"), group: "Harnesses", run: toggleSelected },
      { bind: "space", title: t(lang(), "harnesses.keyToggle"), group: "Harnesses", run: toggleSelected },
      { bind: "d", title: t(lang(), "harnesses.keyDownload"), group: "Harnesses", run: () => void downloadStartA0() },
      { bind: "s", title: t(lang(), "harnesses.keyStop"), group: "Harnesses", run: () => void stopA0() },
      { bind: "u", title: t(lang(), "harnesses.keyUpdate"), group: "Harnesses", run: () => void updateA0() },
      { bind: "x", title: t(lang(), "harnesses.keyRemove"), group: "Harnesses", run: () => void removeA0() },
    ],
  }))
  const width = () => Math.min(dimensions().width - 4, 100)
  return (
    <box width="100%" height="100%" padding={1} flexDirection="column" gap={1} backgroundColor={theme.background.base}>
      <box width="100%" justifyContent="space-between">
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          EVO / harnesses
        </text>
        <text fg={theme.text.muted}>{t(lang(), "harnesses.headerHelp")}</text>
      </box>
      <text fg={theme.text.muted} wrapMode="word">
        {t(lang(), "harnesses.intro")}
      </text>
      <For each={AgentHarness.Definitions}>
        {(definition, index) => {
          const isService = definition.service !== undefined
          const installed = definition.id === "agent-0" ? a0().installed : present(definition)
          const runnable = definition.contract !== undefined || isService
          const status =
            definition.id === "agent-0"
              ? !a0().docker
                ? t(lang(), "harnesses.statusDockerMissing")
                : !a0().installed
                  ? t(lang(), "harnesses.statusNotInstalled")
                  : a0().running
                    ? t(lang(), "harnesses.statusRunning", { port: A0_PORT })
                    : t(lang(), "harnesses.statusStopped")
              : installed
                ? t(lang(), "harnesses.statusInstalled")
                : t(lang(), "harnesses.statusNotFound")
          return (
            <box
              width={width()}
              flexDirection="column"
              gap={0}
              backgroundColor={selected() === index() ? theme.background.raised.high : undefined}
              onMouseOver={() => setSelected(index())}
              onMouseUp={() => (definition.id === "agent-0" ? handleAgentZero() : toggle(definition.id, definition.label, runnable))}
            >
              <box flexDirection="row" gap={2}>
                <text fg={enabled()[definition.id] ? theme.text.feedback.success.base : theme.text.muted} wrapMode="none">
                  {enabled()[definition.id] ? "●" : "○"}
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none">
                  {definition.label}
                </text>
                <text fg={installed ? theme.text.feedback.success.base : theme.text.muted} wrapMode="none">
                  {status}
                </text>
                <text fg={runnable ? theme.text.muted : theme.text.feedback.warning.base} wrapMode="none">
                  {runnable ? (isService ? t(lang(), "harnesses.statusService") : t(lang(), "harnesses.statusVerified")) : t(lang(), "harnesses.statusUnverified")}
                </text>
              </box>
              <Show when={definition.notes}>
                {(notes) => <text fg={theme.text.muted} wrapMode="word">{notes()}</text>}
              </Show>
            </box>
          )
        }}
      </For>
      <SidebarHeading theme={theme} />
      <text fg={theme.text.muted} wrapMode="word">
        {t(lang(), "harnesses.footerNote")}
      </text>
    </box>
  )
}

export default Plugin.define({
  id: "evo.harnesses",
  setup(context) {
    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    context.ui.router.register({
      name: "harnesses",
      render: () => <HarnessPage context={context} onClose={() => context.ui.router.navigate(previous())} />,
    })
    context.ui.slot({
      append: "app",
      render() {
        const langConfig = useConfig()
        const lang = () => langConfig.data.language
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "harnesses.open",
              title: t(lang(), "harnesses.title"),
              group: "System",
              slash: { name: "harnesses" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                if (current.type === "plugin" && current.name === "harnesses") return
                setPrevious({ ...context.ui.router.current() })
                context.ui.dialog.clear()
                context.ui.router.navigate({ type: "plugin", name: "harnesses" })
              },
            },
          ],
        }))
        return null
      },
    })
  },
})