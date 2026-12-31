import { createMemo } from "solid-js"
import { Jepa } from "@opencode/schema/jepa"
import { readCentralConfig, updateCentralConfig } from "../config/central-config"
import {
  JEP_MODELS,
  localJepaModelPath,
  localJepaModels,
  readHostMemory,
  verdict,
  jepaModelsDir,
} from "../feature-plugins/sidebar/jepa-models"
import { downloadJepaModel, downloadProgress, setDownloadProgress } from "../feature-plugins/sidebar/jepa-download"
import { resolveLlamaServerBinary } from "../feature-plugins/sidebar/jepa-server"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useRoute } from "../context/route"
import { useToast } from "../ui/toast"
import { useDialog } from "../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogAlert } from "../ui/dialog-alert"
import { isLocalProvider } from "./model-options"
import { discoverDevices } from "../feature-plugins/sidebar/jepa-discover"
import { useConfig } from "../config"
import { t } from "../i18n"

function readJepaConfig(): Jepa.Config | undefined {
  return Jepa.configOf(readCentralConfig()?.jepa)
}

function writeJepaConfig(patch: Partial<Jepa.Config>) {
  const next = { ...(readJepaConfig() ?? {}), ...patch }
  updateCentralConfig("jepa", next)
}

function backToMenu(dialog: ReturnType<typeof useDialog>, sessionID: string) {
  dialog.replace(() => <DialogJepa sessionID={sessionID} />)
}

/** Live download progress for one model row; a component so Solid keeps it reactive. */
function JepaProgressFooter(props: { id: string; format: (bytes: number) => string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const line = createMemo(() => {
    const current = downloadProgress()
    if (current?.id !== props.id) return ""
    const percent = current.total ? Math.min(100, Math.round((current.bytes / current.total) * 100)) : undefined
    const speed = `${props.format(current.bytesPerSecond)}/s`
    const eta =
      current.total && current.bytesPerSecond > 0
        ? ` · ${t(lang(), "jepa.secondsLeft", { n: Math.max(1, Math.round((current.total - current.bytes) / current.bytesPerSecond)) })}`
        : ""
    return percent === undefined
      ? `${props.format(current.bytes)} · ${speed}${eta}`
      : `${percent}% · ${props.format(current.bytes)}${speed}${eta}`
  })
  return <text>{line()}</text>
}

export function DialogJepa(props: { sessionID: string }) {
  const client = useClient()
  const data = useData()
  const location = useLocation()
  const route = useRoute()
  const dialog = useDialog()
  const toast = useToast()
  const langConfig = useConfig()
  const lang = () => langConfig.data.language

  const setMode = async (mode: Jepa.Mode) => {
    const fresh = await client.api.session.get({ sessionID: props.sessionID }).catch(() => undefined)
    // Never merge into the stale client snapshot: a failed fetch could
    // drop keys (or a previously created attached session) meanwhile.
    if (!fresh) {
      toast.show({ message: t(lang(), "jepa.loadFailedMode"), variant: "error" })
      return
    }
    const current = fresh
    const state = Jepa.stateOf(current.metadata?.[Jepa.KEY]) ?? {}
    let attachedSessionID: string | undefined = state.attachedSessionID
    if (mode !== "off" && !attachedSessionID) {
      const created = await client.api.session
        .create({
          title: t(lang(), "jepa.sidecarTitle"),
          metadata: { [Jepa.ATTACHED_KEY]: { attachedTo: props.sessionID, mode } },
        })
        .catch((error) => {
          toast.error(error)
          return undefined
        })
      if (!created) return
      attachedSessionID = created.id as string
    }
    const error = await client.api
      .session.update({
        sessionID: props.sessionID,
        metadata: {
          ...(current.metadata ?? {}),
          [Jepa.KEY]: {
            mode,
            ...(state.goal ? { goal: state.goal } : {}),
            ...(attachedSessionID ? { attachedSessionID } : {}),
            ...(state.log ? { log: [...state.log] } : {}),
          },
        },
      })
      .then(
        () => undefined,
        (cause) => cause,
      )
    if (error) {
      toast.error(error)
      return
    }
    toast.show({ variant: "success", message: t(lang(), "jepa.modeSet", { mode: mode.toUpperCase() }) })
    dialog.clear()
  }

  const confirmReal = () => {
    const config = readJepaConfig()
    const devices = discoverDevices()
    const enabled = config?.devices ?? {}
    if (!config?.providerID || !config?.modelID) {
      toast.show({ message: t(lang(), "jepa.needLocalFirst"), variant: "error" })
      backToMenu(dialog, props.sessionID)
      return
    }
    if (!devices.some((device) => device.kind === "actuator" && enabled[device.id])) {
      toast.show({ message: t(lang(), "jepa.needActuator"), variant: "error" })
      backToMenu(dialog, props.sessionID)
      return
    }
    dialog.replace(() => (
      <DialogAlert
        title={t(lang(), "jepa.goRealTitle")}
        message={t(lang(), "jepa.goRealBody")}
        onConfirm={() => void setMode("real")}
      />
    ))
  }

  const setModeChoice = () => {
    const current = Jepa.modeOf(Jepa.stateOf(data.session.get(props.sessionID)?.metadata?.[Jepa.KEY])?.mode)
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "jepa.modeTitle")}
        description={t(lang(), "jepa.modeDesc")}
        options={[
          { title: "OFF", value: "off" as const, footer: current === "off" ? t(lang(), "jepa.current") : undefined },
          { title: "TEST", value: "test" as const, footer: current === "test" ? t(lang(), "jepa.current") : undefined },
          { title: "REAL", value: "real" as const, footer: current === "real" ? t(lang(), "jepa.current") : undefined },
        ]}
        onSelect={(option) => {
          if (option.value === "real") confirmReal()
          else void setMode(option.value)
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const devicesDialog = () => {
    const devices = discoverDevices()
    const enabled = readJepaConfig()?.devices ?? {}
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "jepa.devicesTitle")}
        description={t(lang(), "jepa.devicesDesc")}
        options={[
          ...devices.map((device) => ({
            title: `${enabled[device.id] ? "[x]" : "[ ]"} ${device.name}`,
            value: device.id,
            footer: `${device.kind} · ${device.source} · ${device.path}${device.position ? ` · @${device.position.x},${device.position.y},${device.position.z}` : ""}${device.details?.address ? ` · ${device.details.address}` : ""}`,
          })),
          { title: t(lang(), "jepa.rescan"), value: "__rescan__" },
          { title: t(lang(), "jepa.back"), value: "__back__" },
        ]}
        onSelect={(option) => {
          if (option.value === "__rescan__") {
            devicesDialog()
            return
          }
          if (option.value === "__back__") {
            backToMenu(dialog, props.sessionID)
            return
          }
          const device = devices.find((item) => item.id === option.value)
          if (!device) return
          try {
            writeJepaConfig({ devices: { ...readJepaConfig()?.devices, [device.id]: !enabled[device.id] } })
          } catch (error) {
            toast.error(error)
          }
          devicesDialog()
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const providerDialog = () => {
    const discovered = (data.location.provider.list(location.ref) ?? []).filter(isLocalProvider)
    // YSR first when present: the user's preferred default, then the managed
    // dedicated llama.cpp server, then any other discovered local provider.
    const providers = [
      ...discovered.filter((provider) => provider.id === "yodia-smart-router"),
      ...(resolveLlamaServerBinary() ? [{ id: "llamacpp", name: t(lang(), "jepa.llamacppName") }] : []),
      ...discovered.filter((provider) => provider.id !== "yodia-smart-router"),
    ]
    if (providers.length === 0) {
      dialog.replace(() => (
        <DialogAlert
          title={t(lang(), "jepa.noLocalTitle")}
          message={t(lang(), "jepa.noLocalBody")}
          onConfirm={() => backToMenu(dialog, props.sessionID)}
        />
      ))
      return
    }
    const config = readJepaConfig()
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "jepa.providerTitle")}
        description={t(lang(), "jepa.providerDesc")}
        options={providers.map((provider) => ({
          title: provider.name ?? provider.id,
          value: provider.id,
          footer: config?.providerID === provider.id ? t(lang(), "jepa.current") : provider.id,
        }))}
        onSelect={(option) => {
          try {
            // A provider switch invalidates the old model choice.
            writeJepaConfig({ providerID: option.value, modelID: undefined })
            toast.show({ message: t(lang(), "jepa.providerSet", { id: option.value }), variant: "success" })
          } catch (error) {
            toast.error(error)
          }
          modelDialog()
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const modelDialog = () => {
    const providerID = readJepaConfig()?.providerID
    const models: Array<{ modelID: string; providerID?: string }> =
      providerID === "llamacpp"
        ? localJepaModels().map((spec) => ({ modelID: spec.id, providerID }))
        : (data.location.model.list(location.ref) ?? []).filter(
            (model) => model.providerID === providerID && (model.type === undefined || model.type === "chat"),
          )
    const config = readJepaConfig()
    dialog.replace(() => (
      <DialogSelect
        title={providerID ? t(lang(), "jepa.modelTitleFor", { provider: providerID }) : t(lang(), "jepa.modelTitle")}
        description={t(lang(), "jepa.modelDesc")}
        options={[
          ...(models.length
            ? models.map((model) => ({
                title: model.modelID,
                value: model.modelID,
                footer: config?.modelID === model.modelID ? t(lang(), "jepa.current") : undefined,
              }))
            : [{ title: t(lang(), "jepa.noModelsYet"), value: "__none__", disabled: true }]),
          { title: t(lang(), "jepa.back"), value: "__back__" },
        ]}
        onSelect={(option) => {
          if (option.value === "__back__") {
            backToMenu(dialog, props.sessionID)
            return
          }
          try {
            writeJepaConfig({ modelID: option.value })
            toast.show({ message: t(lang(), "jepa.modelSet", { id: option.value }), variant: "success" })
          } catch (error) {
            toast.error(error)
          }
          backToMenu(dialog, props.sessionID)
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const formatBytes = (bytes: number) =>
    bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${Math.round(bytes / 1024 ** 2)} MiB`

  const startDownload = (id: string) => {
    const spec = JEP_MODELS.find((model) => model.id === id)
    if (!spec) return
    if (localJepaModelPath(spec)) {
      toast.show({ message: t(lang(), "jepa.alreadyDownloaded", { name: spec.name, dir: jepaModelsDir() }), variant: "info" })
      return
    }
    setDownloadProgress({ id, bytes: 0, total: undefined, bytesPerSecond: 0 })
    const handle = downloadJepaModel(spec, (progress) => setDownloadProgress({ id, ...progress }))
    void handle.promise.then(
      () => {
        setDownloadProgress(undefined)
        toast.show({ message: t(lang(), "jepa.downloadedToast", { name: spec.name }), variant: "success" })
      },
      (error) => {
        setDownloadProgress(undefined)
        toast.show({ message: t(lang(), "jepa.downloadFailed", { error: error instanceof Error ? error.message : String(error) }), variant: "error" })
      },
    )
  }

  const useModel = (id: string) => {
    const spec = JEP_MODELS.find((model) => model.id === id)
    const path = spec ? localJepaModelPath(spec) : undefined
    if (!path) {
      toast.show({ message: t(lang(), "jepa.downloadFirst"), variant: "warning" })
      return
    }
    writeJepaConfig({ providerID: "llamacpp", modelID: id })
    toast.show({ message: t(lang(), "jepa.policySet", { name: spec?.name ?? id }), variant: "success" })
    backToMenu(dialog, props.sessionID)
  }

  const modelsDialog = () => {
    const memory = readHostMemory()
    const options: DialogSelectOption<string>[] = JEP_MODELS.map<DialogSelectOption<string>>((spec) => {
      const check = verdict(spec, memory)
      const downloaded = localJepaModelPath(spec) !== undefined
      return {
        title: spec.name,
        value: spec.id,
        footer: downloadProgress()?.id === spec.id ? <JepaProgressFooter id={spec.id} format={formatBytes} /> : `${formatBytes(spec.bytes)} · ${check.text}${downloaded ? ` · ${t(lang(), "jepa.downloadedShort")}` : ""}`,
        detail: spec.note,
      }
    }).concat([{ title: t(lang(), "jepa.back"), value: "__back__" }])
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "jepa.modelsTitle")}
        description={t(lang(), "jepa.modelsDesc")}
        options={options}
        onSelect={(option) => {
          if (option.value === "__back__") {
            backToMenu(dialog, props.sessionID)
            return
          }
          const downloaded = localJepaModelPath(JEP_MODELS.find((model) => model.id === option.value)!) !== undefined
          if (downloaded) useModel(option.value)
          else startDownload(option.value)
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const pollDialog = () => {
    dialog.replace(() => (
      <DialogPrompt
        title={t(lang(), "jepa.pollTitle")}
        subtitle={t(lang(), "jepa.pollSubtitle")}
        onCancel={() => backToMenu(dialog, props.sessionID)}
        onConfirm={(input) => {
          const value = Number.parseInt(input.trim(), 10)
          if (!Number.isFinite(value) || value < 250 || value > 60_000) {
            toast.show({ message: t(lang(), "jepa.pollInvalid"), variant: "error" })
            backToMenu(dialog, props.sessionID)
            return
          }
          try {
            writeJepaConfig({ pollMs: value })
            toast.show({ message: t(lang(), "jepa.pollSet", { ms: value }), variant: "success" })
          } catch (error) {
            toast.error(error)
          }
          backToMenu(dialog, props.sessionID)
        }}
      />
    ))
  }

  const goalDialog = () => {
    const current = Jepa.stateOf(data.session.get(props.sessionID)?.metadata?.[Jepa.KEY])?.goal ?? ""
    dialog.replace(() => (
      <DialogPrompt
        title={t(lang(), "jepa.goalTitle")}
        subtitle={t(lang(), "jepa.goalSubtitle")}
        value={current}
        onCancel={() => backToMenu(dialog, props.sessionID)}
        onConfirm={async (input) => {
          const goal = input.trim()
          const fresh = await client.api.session.get({ sessionID: props.sessionID }).catch(() => undefined)
          if (!fresh) {
            toast.show({ message: t(lang(), "jepa.loadFailedGoal"), variant: "error" })
            backToMenu(dialog, props.sessionID)
            return
          }
          const state = Jepa.stateOf(fresh.metadata?.[Jepa.KEY]) ?? {}
          await client.api
            .session.update({
              sessionID: props.sessionID,
              metadata: {
                ...(fresh.metadata ?? {}),
                [Jepa.KEY]: {
                  ...(state.mode ? { mode: state.mode } : {}),
                  ...(goal ? { goal } : {}),
                  ...(state.attachedSessionID ? { attachedSessionID: String(state.attachedSessionID) } : {}),
                  ...(state.log ? { log: [...state.log] } : {}),
                },
              },
            })
            .catch(toast.error)
          toast.show({ message: goal ? t(lang(), "jepa.goalSet", { goal }) : t(lang(), "jepa.goalCleared"), variant: "success" })
          backToMenu(dialog, props.sessionID)
        }}
      />
    ))
  }

  const attachedDialog = () => {
    const state = Jepa.stateOf(data.session.get(props.sessionID)?.metadata?.[Jepa.KEY])
    const attached = state?.attachedSessionID
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "jepa.attachedTitle")}
        description={t(lang(), "jepa.attachedDesc")}
        options={[
          ...(attached
            ? [{ title: t(lang(), "jepa.openAttached", { id: attached }), value: "__open__" as const }]
            : [{ title: t(lang(), "jepa.noAttached"), value: "__none__" as const }]),
          { title: t(lang(), "jepa.back"), value: "__back__" as const },
        ]}
        onSelect={(option) => {
          if (option.value === "__open__" && attached) route.navigate({ type: "session", sessionID: attached })
          else if (option.value === "__back__") backToMenu(dialog, props.sessionID)
          else dialog.clear()
        }}
        onCancel={() => backToMenu(dialog, props.sessionID)}
      />
    ))
  }

  const config = readJepaConfig()
  const devices = discoverDevices()
  const enabledCount = devices.filter((device) => config?.devices?.[device.id]).length
  const currentState = Jepa.stateOf(data.session.get(props.sessionID)?.metadata?.[Jepa.KEY])
  const current = Jepa.modeOf(currentState?.mode)
  return (
    <DialogSelect
        title="JEPA"
        description={t(lang(), "jepa.mainDesc")}
        options={[
          { title: t(lang(), "jepa.modeLabel"), value: "mode" as const, footer: current.toUpperCase() },
          {
            title: t(lang(), "jepa.devicesMenu"),
            value: "devices" as const,
            footer: devices.length ? t(lang(), "jepa.devicesCount", { n: enabledCount, total: devices.length }) : t(lang(), "jepa.noneDiscovered"),
          },
          {
            title: t(lang(), "jepa.providerMenu"),
            value: "provider" as const,
            footer: config?.providerID && config?.modelID ? `${config.providerID}/${config.modelID}` : t(lang(), "jepa.notSet"),
          },
          { title: t(lang(), "jepa.modelsMenu"), value: "download" as const, footer: t(lang(), "jepa.curated", { n: JEP_MODELS.length }) },
          { title: t(lang(), "jepa.goalMenu"), value: "goal" as const, footer: currentState?.goal ?? t(lang(), "jepa.noneValue") },
          { title: t(lang(), "jepa.pollMenu"), value: "poll" as const, footer: `${config?.pollMs ?? 2000} ms` },
          { title: t(lang(), "jepa.attachedMenu"), value: "attached" as const },
        ]}
        onSelect={(option) => {
          if (option.value === "mode") setModeChoice()
          else if (option.value === "devices") devicesDialog()
          else if (option.value === "provider") providerDialog()
          else if (option.value === "download") modelsDialog()
          else if (option.value === "goal") goalDialog()
          else if (option.value === "poll") pollDialog()
          else if (option.value === "attached") attachedDialog()
        }}
        onCancel={() => dialog.clear()}
    />
  )
}
