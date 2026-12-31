import { Plugin } from "@opencode/plugin/tui"
import { t } from "../../i18n"
import { useConfig } from "../../config"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Jepa } from "@opencode/schema/jepa"
import { readCentralConfig } from "../../config/central-config"
import { useToast } from "../../ui/toast"
import { SidebarHeading } from "./section"
import { DialogJepa } from "../../component/dialog-jepa"
import { discoverDevicesAsync, type Device } from "./jepa-discover"
import { canDispatch, readSensor, verifyActuator, writeActuator } from "./jepa-adapters"
import { JEP_MODELS, localJepaModelPath, localJepaModelFile } from "./jepa-models"
import { ensureJepaServer, jepaServerState, stopJepaServer } from "./jepa-server"
import {
  actionToJepa,
  defaultBaseURL,
  heuristicPrediction,
  parseModelAction,
  senseSummary,
  validateAction,
  type SensorReading,
} from "./jepa-policy"

function readJepaConfig(): Jepa.Config | undefined {
  return Jepa.configOf(readCentralConfig()?.jepa)
}

const LOG_LIMIT = 20
const PREVIEW = 4
const HISTORY_LIMIT = 8

/** The value a dispatched action carries, parsed from its rendered text. */
function actionValue(action: Jepa.Action): string | undefined {
  const match = / -> (\S+?)(?: \(|$)/.exec(action.text)
  return match?.[1]
}

export function SidebarJepa(props: { context: Plugin.Context; sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const toast = useToast()
  const [hovered, setHovered] = createSignal(false)
  const [configVersion, setConfigVersion] = createSignal(0)
  const [rescan, setRescan] = createSignal(0)
  const [log, setLog] = createSignal<Jepa.Action[]>([])
  const [queue, setQueue] = createSignal<Jepa.Action[]>([])
  const [dispatching, setDispatching] = createSignal(false)

  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const state = createMemo(() => Jepa.stateOf(session()?.metadata?.[Jepa.KEY]))
  const mode = createMemo<Jepa.Mode>(() => state()?.mode ?? "off")
  const config = createMemo<Jepa.Config | undefined>(() => {
    void configVersion()
    return readJepaConfig()
  })
  // Device discovery is async and only runs while JEPA is on: the old
  // synchronous scan every 3s (even off) stalled the input thread on
  // busy hosts — typing froze whenever a scan landed.
  const [devicesResource] = createResource(
    () => (mode() === "off" ? undefined : rescan()),
    async () => discoverDevicesAsync(),
  )
  const devices = createMemo<Device[]>(() => devicesResource.latest ?? [])
  const enabled = createMemo(() => config()?.devices ?? {})
  const enabledDevices = createMemo(() => devices().filter((device) => enabled()[device.id]))

  const openSetup = () => {
    props.context.ui.dialog.show(() => <DialogJepa sessionID={props.sessionID} />)
  }

  // Central config and the dev/sysfs tree change outside this component;
  // poll them lightly so the section reflects dialog edits and hot-plug.
  // Dormant while JEPA is off: no bumps, no scans, no re-renders.
  const refresh = setInterval(() => {
    if (mode() === "off") return
    setConfigVersion((value) => value + 1)
    setRescan((value) => value + 1)
  }, 3000)
  onCleanup(() => clearInterval(refresh))

  // The dedicated JEPA server exists only while JEPA runs, so its VRAM/RAM
  // comes back the moment the mode goes off.
  createEffect(() => {
    if (mode() === "off") stopJepaServer()
  })

  // Mode switch: OFF -> TEST -> REAL (REAL is confirmed in the dialog).
  const switchMode = () => {
    const next: Jepa.Mode = mode() === "off" ? "test" : mode() === "test" ? "real" : "off"
    if (next === "real") {
      openSetup()
      toast.show({ message: t(lang(), "sidebar.jepaRealConfirm"), variant: "info" })
      return
    }
    void props.context.client.session
      .get({ sessionID: props.sessionID })
      .catch(() => undefined)
      .then(async (fresh) => {
        // Never merge into the stale client snapshot: a failed fetch could
        // drop keys (or a previously created attached session) meanwhile.
        if (!fresh) {
          toast.show({ message: t(lang(), "sidebar.jepaToggleFailed"), variant: "error" })
          return
        }
        const current = fresh
        const previous = Jepa.stateOf(current.metadata?.[Jepa.KEY]) ?? {}
        let attachedSessionID = previous.attachedSessionID as string | undefined
        if (next !== "off" && !attachedSessionID) {
          const created = await props.context.client.session
            .create({
              title: t(lang(), "jepa.sidecarTitle"),
              metadata: { [Jepa.ATTACHED_KEY]: { attachedTo: props.sessionID, mode: next } },
            })
            .catch((error) => {
              toast.error(error)
              return undefined
            })
          if (!created) return
          attachedSessionID = created.id as string
        }
        await props.context.client.session
          .update({
            sessionID: props.sessionID,
            metadata: {
              ...(current.metadata ?? {}),
              [Jepa.KEY]: {
                mode: next,
                ...(previous.goal ? { goal: previous.goal } : {}),
                ...(attachedSessionID ? { attachedSessionID } : {}),
                ...(previous.log ? { log: [...previous.log] } : {}),
              },
            },
          })
          .catch(toast.error)
      })
  }

  const [history, setHistory] = createSignal<string[]>([])
  const currentMode = (): "test" | "real" => {
    const value = mode()
    return value === "off" ? "test" : value
  }
  // Policy failures surface in the log at most once per 30s, per mounted section.
  let lastPolicyErrorAt = 0
  const notePolicyError = (message: string) => {
    const now = Date.now()
    if (now - lastPolicyErrorAt < 30_000) return
    lastPolicyErrorAt = now
    record({
      id: `jepa_${now.toString(36)}`,
      time: now,
      kind: "error",
      text: `policy unreachable: ${message}`,
      mode: currentMode(),
      applied: false,
    })
  }

  const record = (action: Jepa.Action) => {
    const next = [...log(), action].slice(-LOG_LIMIT)
    setLog(next)
    void persistLog(next)
  }

  // Serialize persistence: concurrent records would otherwise race on
  // fresh-fetch + wholesale update and drop each other's log entries.
  // The log is stamped on the *root* session's evo.jepa state, not the
  // attached sidecar's: the instruction source reads the session's own
  // metadata, so the log only reaches the agent this way.
  let persistChain: Promise<unknown> = Promise.resolve()
  const persistLog = (items: Jepa.Action[]) => {
    persistChain = persistChain.then(async () => {
      const fresh = await props.context.client.session.get({ sessionID: props.sessionID }).catch(() => undefined)
      if (!fresh) return
      const previous = Jepa.stateOf(fresh.metadata?.[Jepa.KEY]) ?? {}
      await props.context.client.session
        .update({
          sessionID: props.sessionID,
          metadata: {
            ...(fresh.metadata ?? {}),
            [Jepa.KEY]: {
              mode: mode(),
              ...(state()?.goal ? { goal: state()?.goal } : {}),
              ...(previous.attachedSessionID ? { attachedSessionID: previous.attachedSessionID } : {}),
              log: items.slice(-LOG_LIMIT).map((item) => item.text),
            },
          },
        })
        .catch(() => undefined)
    })
    return persistChain
  }

  // Restore the persisted log on mount, so a restart keeps the preview.
  createEffect(() => {
    const stored = state()?.log
    if (!stored) return
    untrack(() =>
      setLog((current) =>
        current.length > 0
          ? current
          : stored.slice(-LOG_LIMIT).map((text, index) => ({
              id: `jepa_restored_${index}`,
              time: 0,
              kind: "sense" as const,
              text,
              mode: mode() === "off" ? "test" : (mode() as "test" | "real"),
              applied: false,
            })),
      ),
    )
  })

  // REAL dispatch is strictly serialized: one actuator write at a time.
  const drainQueue = async () => {
    if (dispatching()) return
    setDispatching(true)
    while (queue().length > 0) {
      // OFF must stop dispatch immediately, not after draining.
      if (mode() === "off") break
      const [action, ...rest] = queue()
      setQueue(rest)
      if (!action || action.deviceID === undefined) continue
      const device = devices().find((item) => item.id === action.deviceID)
      const value = actionValue(action)
      if (!device || value === undefined) {
        record({ ...action, kind: "blocked", applied: false, text: `${action.text} — no explicit value, not written` })
        continue
      }
      const failure = writeActuator(device, value)
      if (failure) {
        record({ ...action, kind: "error", applied: false, text: `${action.text} — ${failure}` })
        continue
      }
      // GPIO reads back, so REAL can prove the write landed instead of assuming.
      const verified = verifyActuator(device, value)
      record({
        ...action,
        kind: "act",
        applied: verified !== false,
        text:
          verified === undefined
            ? action.text
            : verified
              ? `${action.text} (readback verified)`
              : `${action.text} — readback mismatch`,
      })
    }
    setDispatching(false)
  }

  const askPolicy = async (readings: SensorReading[], actuators: Device[]): Promise<Jepa.Action | undefined> => {
    const current = mode()
    if (current === "off") return undefined
    const cfg = config()
    if (!cfg?.providerID || !cfg?.modelID) {
      // TEST-only heuristic demonstration; REAL without a model is blocked in the dialog.
      return current === "test" ? heuristicPrediction(readings, actuators, enabled()) : undefined
    }
    const ref = session()?.location
    const provider = ref
      ? props.context.data.location.provider.list(ref)?.find((item) => item.id === cfg.providerID)
      : undefined
    let baseURL: string | undefined
    if (cfg.providerID === "llamacpp") {
      // Dedicated EVO JEPA server: a second small model beside the agent's
      // backend, so JEPA never evicts the agent's model through YSR.
      const spec = JEP_MODELS.find((model) => model.id === cfg.modelID)
      const modelPath =
        (spec ? localJepaModelPath(spec) : undefined) ??
        (cfg.modelID.startsWith("/") ? cfg.modelID : undefined) ??
        localJepaModelFile(cfg.modelID)
      if (!modelPath) {
        notePolicyError(t(lang(), "jepa.noModelError"))
        return undefined
      }
      const started = await ensureJepaServer(modelPath).catch(() => undefined)
      baseURL = started?.baseURL
    } else {
      // A provider switch away from the dedicated server must release its memory.
      if (jepaServerState().baseURL !== undefined) stopJepaServer()
      baseURL =
        (typeof provider?.settings?.baseURL === "string" && provider.settings.baseURL) ||
        defaultBaseURL(cfg.providerID)
    }
    if (!baseURL) return undefined
    try {
      const host = new URL(baseURL).hostname
      if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1" && host !== "[::1]") return undefined
      const response = await fetch(`${baseURL.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: cfg.modelID,
          messages: [
            {
              role: "system",
              content:
                "You are a JEPA latent world-model policy bridge. Given sensor readings, predict the next action toward the stated goal (if any) and return exactly one JSON object: {action, deviceID, value?, confidence?, reason?}. Actuator deviceIDs are listed in the prompt; choose only from them. Set value to \"0\" or \"1\" for GPIO. Reply with JSON only.",
            },
            {
              role: "user",
              content: `${state()?.goal ? `Goal: ${state()?.goal}. ` : ""}Recent sensor history: ${history().join(" | ") || "none yet"}. Current sensors: ${senseSummary(readings)}. Actuators: ${actuators.map((device) => `${device.name} (${device.id})`).join("; ") || "none"}.`,
            },
          ],
        }),
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) {
        notePolicyError(`policy endpoint HTTP ${response.status}`)
        return undefined
      }
      const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
      const text = body.choices?.[0]?.message?.content
      const parsed = text ? parseModelAction(text) : undefined
      if (!parsed) {
        notePolicyError(t(lang(), "jepa.noParsableAction"))
        return undefined
      }
      const problem = validateAction(parsed, devices(), enabled(), current, canDispatch)
      if (problem) {
        return {
          id: `jepa_${Date.now().toString(36)}`,
          time: Date.now(),
          kind: "blocked",
          deviceID: parsed.deviceID,
          text: `${parsed.action} blocked: ${problem}`,
          mode: current,
          applied: false,
        }
      }
      return actionToJepa(parsed, current, false)
    } catch (error) {
      notePolicyError(error instanceof Error ? error.message : String(error))
      return undefined
    }
  }

  // Parallel sensing/prediction loop: independent of the normal agent,
  // and never a child of the active session. The loop depends only on the
  // mode; the 3 s config/rescan poll must not restart it (pollMs read via
  // untrack), and the sync prefix of a tick is untracked too.
  createEffect(() => {
    const current = mode()
    if (current === "off") return
    let cancelled = false
    let busy = false
    let warnedEmpty = false
    const tick = async () => {
      // A slow policy call must not overlap the next tick (short pollMs).
      if (cancelled || busy) return
      busy = true
      try {
        const readings: SensorReading[] = untrack(() =>
          enabledDevices()
            .filter((device) => device.source === "gpio" || device.source === "input" || device.source === "serial" || device.source === "i2c")
            .map((device) => ({ device, value: readSensor(device) })),
        )
        setHistory((items) => [...items, senseSummary(readings)].slice(-HISTORY_LIMIT))
        if (readings.length === 0) {
          // Once per dry spell, not every tick: each record also persists
          // (session fetch + update), so repeating it every poll interval
          // is pure churn on top of a spammy log.
          if (!warnedEmpty) {
            warnedEmpty = true
            record({
              id: `jepa_${Date.now().toString(36)}`,
              time: Date.now(),
              kind: "sense",
              text: t(lang(), "jepa.noSensors"),
              mode: current,
              applied: false,
            })
          }
          return
        }
        warnedEmpty = false
        const actuators = untrack(() => enabledDevices().filter((device) => device.kind === "actuator"))
        const action = await askPolicy(readings, actuators)
        if (cancelled || !action) return
        if (mode() === "real" && action.kind === "act") {
          setQueue((items) => [...items, action])
          void drainQueue()
        } else {
          record(action)
        }
      } finally {
        busy = false
      }
    }
    // Untracked: tick's synchronous prefix writes history (and reads it via
    // askPolicy), which would otherwise re-trigger this effect forever —
    // a self-sustaining loop that pegged a core and starved all input
    // whenever JEPA was on.
    untrack(() => {
      void tick()
    })
    const interval = setInterval(() => void tick(), untrack(() => config()?.pollMs ?? 2000))
    onCleanup(() => {
      cancelled = true
      clearInterval(interval)
    })
  })

  const recent = () => log().slice(-PREVIEW).reverse()

  // The section exists only while JEPA is in test or real mode; off hides
  // it entirely (the /jepa dialog is the way back in). Gated with `visible`
  // on the root box (not a Show wrapper, whose insertion path recurses in
  // this reconciler for this tree).
  return (
    // The row doubles as the re-enable entry point: hidden entirely while off,
    // the rail lost the only click target to bring JEPA back, so off keeps a
    // visible entry row (the sensing loop, discovery and polling stay stopped).
    <box>
      <box
        onMouseOver={() => setHovered(true)}
        onMouseOut={() => setHovered(false)}
        onMouseUp={() => void switchMode()}
      >
        <SidebarHeading
          title="JEPA"
          theme={theme}
          color={mode() === "real" ? theme.text.feedback.error.base : mode() === "test" ? theme.text.feedback.warning.base : undefined}
        />
        <text
          fg={mode() === "real" ? theme.text.feedback.error.base : mode() === "test" ? theme.text.feedback.warning.base : theme.text.muted}
          attributes={hovered() ? TextAttributes.UNDERLINE : undefined}
          wrapMode="none"
        >
          <span
            style={{
              fg: theme.text.base,
              attributes: TextAttributes.BOLD,
            }}
          >
            {mode().toUpperCase()}
          </span>{" "}
          · {mode() === "off" ? t(lang(), "jepa.clickToEnable") : mode() === "test" ? t(lang(), "jepa.dryRun") : t(lang(), "jepa.liveActuators")}
        </text>
      </box>
      <box onMouseUp={openSetup}>
        <text fg={theme.text.muted} wrapMode="none">
          {config()?.providerID && config()?.modelID
            ? mode() === "off"
              ? `${config()!.providerID}/${config()!.modelID}`
              : `${config()!.providerID}/${config()!.modelID} · ${t(lang(), "jepa.devicesLine", { n: enabledDevices().length })}`
            : t(lang(), "jepa.noPolicyModel")}
        </text>
      </box>
      <Show when={state()?.goal}>
        <text fg={theme.text.muted} wrapMode="none">{t(lang(), "jepa.goalLine", { goal: state()?.goal ?? "" })}</text>
      </Show>
      <Show when={log().length > 0}>
        <box flexDirection="column" gap={0}>
          <For each={recent()}>
            {(action) => (
              <text fg={theme.text.muted} wrapMode="none">
                {action.kind === "act" && action.applied
                  ? `▸ ${action.text.slice(0, 34)}`
                  : action.kind === "blocked" || action.kind === "error"
                    ? `! ${action.text.slice(0, 34)}`
                    : `◇ ${action.text.slice(0, 34)}`}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}

export default Plugin.define({
  id: "evo.sidebar.jepa",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarJepa context={context} sessionID={props.sessionID} />,
    })
  },
})
