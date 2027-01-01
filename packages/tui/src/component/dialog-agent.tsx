import { AgentHarness } from "@opencode/schema/agent-harness"
import { existsSync } from "node:fs"
import { createMemo, createSignal, onMount } from "solid-js"
import { useData } from "../context/data"
import { useDialog } from "../ui/dialog"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useToast } from "../ui/toast"
import { useConfig } from "../config"
import { t } from "../i18n"
import { DialogSelect } from "../ui/dialog-select"
import { DialogPrompt } from "../ui/dialog-prompt"
import type { CustomAgentEntry } from "./agent-config"
import {
  harnessIDFromAgent,
  isBuiltinAgent,
  isHarnessAgent,
  readCustomAgents,
  readHarnessOptIns,
  saveCustomAgent,
  saveHarnessOptIn,
} from "./agent-config"

/**
 * The /agents manager. Available agents (build, plan, activated harness
 * and custom agents) switch on Enter like Shift+Tab does; below them,
 * deactivated agents (only while any exist) and discovered machine
 * harnesses that are not activated yet. F5 adds a custom agent, F6
 * manages the selected one (rename, prompt, model, mode, deactivate,
 * delete — built-ins refuse all of it).
 */

type Row =
  | { kind: "agent"; id: string }
  | { kind: "disabled"; id: string }
  | { kind: "discovered"; definition: AgentHarness.Definition }

function present(definition: AgentHarness.Definition, serviceReady: string[]) {
  // Service-shaped harnesses (Agent Zero) are Docker web UIs on 127.0.0.1,
  // not CLIs: they count as present when the endpoint answers, probed on mount.
  if (definition.service) return serviceReady.includes(definition.id)
  if (definition.bins.some((bin) => Bun.which(bin) !== null)) return true
  const home = process.env.HOME ?? ""
  return definition.dirs.some((dir) => existsSync(dir.startsWith("~") ? `${home}${dir.slice(1)}` : dir))
}

function runnable(definition: AgentHarness.Definition) {
  return definition.contract !== undefined || definition.service !== undefined
}

export function DialogAgent() {
  const local = useLocal()
  const dialog = useDialog()
  const data = useData()
  const location = useLocation()
  const toast = useToast()
  const langConfig = useConfig()
  const lang = () => langConfig.data.language

  // Probe service-shaped harness endpoints once so a Docker harness
  // (Agent Zero) shows up in Discovered without a CLI binary or config dir.
  const [serviceReady, setServiceReady] = createSignal<string[]>([])
  onMount(() => {
    for (const definition of AgentHarness.Definitions) {
      if (!definition.service) continue
      fetch(`${definition.service.baseURL}${definition.service.settingsPath}`, {
        signal: AbortSignal.timeout(2_000),
      })
        .then((response) => {
          if (response.status > 0) setServiceReady((ids) => (ids.includes(definition.id) ? ids : [...ids, definition.id]))
        })
        .catch(() => {})
    }
  })

  const refresh = () => dialog.replace(() => <DialogAgent />)

  const serverAgents = createMemo(() => (data.location.agent.list(location.ref) ?? []).filter((agent) => !agent.hidden))

  const options = createMemo(() => {
    const rows: (ReturnType<typeof makeOption>)[] = []
    for (const agent of serverAgents()) {
      rows.push(
        makeOption({
          kind: "agent",
          id: agent.id,
          title: agent.name || agent.id,
          description: agent.description,
          footer:
            agent.id === local.agent.current()?.id
              ? t(lang(), "agent.current")
              : isHarnessAgent(agent.id)
                ? t(lang(), "agent.harness")
                : agent.mode === "subagent"
                  ? t(lang(), "agent.subagentOnly")
                  : undefined,
        }),
      )
    }
    const custom = readCustomAgents()
    const optIns = readHarnessOptIns()
    const disabled: string[] = []
    for (const [id, entry] of Object.entries(custom)) if (entry.disabled) disabled.push(id)
    for (const [id, entry] of Object.entries(optIns)) {
      const parsed = typeof entry === "boolean" ? { enabled: entry } : entry
      if (!parsed.enabled) disabled.push(`harness-${id}`)
    }
    for (const id of disabled) {
      rows.push(
        makeOption({
          kind: "disabled",
          id,
          title: id,
          description: isHarnessAgent(id)
            ? t(lang(), "agent.deactivatedHarness", { label: AgentHarness.Definitions.find((item) => item.id === harnessIDFromAgent(id))?.label ?? "harness" })
            : t(lang(), "agent.deactivatedCustom"),
          footer: t(lang(), "agent.disabledFooter"),
        }),
      )
    }
    for (const definition of AgentHarness.Definitions) {
      if (optIns[definition.id] !== undefined) continue
      if (!present(definition, serviceReady())) continue
      rows.push(
        makeOption({
          kind: "discovered",
          id: `harness-${definition.id}`,
          definition,
          title: definition.label,
          description: definition.notes ?? t(lang(), "agent.locallyInstalled"),
          footer: runnable(definition)
            ? definition.service
              ? t(lang(), "agent.serviceActivate")
              : t(lang(), "agent.installedActivate")
            : t(lang(), "agent.noContractYet"),
        }),
      )
    }
    return rows
  })

  function makeOption(input: {
    kind: Row["kind"]
    id: string
    title: string
    description?: string
    footer?: string
    definition?: AgentHarness.Definition
  }) {
    const row: Row =
      input.kind === "discovered"
        ? { kind: "discovered", definition: input.definition! }
        : { kind: input.kind, id: input.id }
    return {
      value: row,
      title: input.title,
      description: input.description,
      footer: input.footer,
      category: input.kind === "agent" ? t(lang(), "agent.catAvailable") : input.kind === "disabled" ? t(lang(), "agent.catDisabled") : t(lang(), "agent.catDiscovered"),
    }
  }

  const select = (row: Row) => {
    if (row.kind === "discovered") {
      activateSetup(row.definition)
      return
    }
    if (row.kind === "disabled") {
      manage(row.id)
      return
    }
    const agent = serverAgents().find((item) => item.id === row.id)
    if (agent?.mode === "subagent") {
      manage(row.id)
      return
    }
    local.agent.set(row.id)
    dialog.clear()
  }

  const manage = (id: string) => {
    const custom = readCustomAgents()
    const optIns = readHarnessOptIns()
    const entry = custom[id]
    if (isBuiltinAgent(id)) {
      dialog.replace(() => (
        <DialogSelect
          title={id}
          description={t(lang(), "agent.builtinNote")}
          options={[{ title: t(lang(), "agent.back"), value: "back" }]}
          onSelect={() => refresh()}
          onCancel={() => refresh()}
        />
      ))
      return
    }
    if (isHarnessAgent(id)) {
      const harnessID = harnessIDFromAgent(id)
      const definition = AgentHarness.Definitions.find((item) => item.id === harnessID)
      const optIn = optIns[harnessID]
      const enabled = typeof optIn === "boolean" ? optIn : (optIn?.enabled ?? false)
      const prompt = (name: string, value: string, subtitle: string, onConfirm: (input: string) => void) =>
        dialog.replace(() => (
          <DialogPrompt
            title={t(lang(), "agent.nameFor", { name, label: definition?.label ?? harnessID })}
            subtitle={subtitle}
            value={value}
            onCancel={() => manage(id)}
            onConfirm={onConfirm}
          />
        ))
      dialog.replace(() => (
        <DialogSelect
          title={id}
          description={definition?.notes ?? definition?.label}
          options={[
            { title: t(lang(), "agent.editDisplayName"), value: "name" },
            { title: t(lang(), "agent.editContextPrompt"), value: "prompt" },
            ...(enabled
              ? [{ title: t(lang(), "agent.deactivate"), value: "deactivate" as const }]
              : [{ title: t(lang(), "agent.activate"), value: "activate" as const }]),
            { title: t(lang(), "agent.removeOptIn"), value: "remove" as const },
            { title: t(lang(), "agent.back"), value: "back" as const },
          ]}
          onSelect={(option) => {
            const current = optIns[harnessID]
            const base = typeof current === "boolean" ? { enabled: current } : { ...current }
            if (option.value === "name") {
              prompt("Display name", typeof current === "object" && current?.name ? current.name : definition?.label ?? "", t(lang(), "agent.nameSubtitle", { id: harnessID }), (input) => {
                saveHarnessOptIn(harnessID, { ...base, enabled: base.enabled, name: input.trim() || undefined })
                toast.show({ message: t(lang(), "agent.displayNameSaved"), variant: "success" })
                manage(id)
              })
            } else if (option.value === "prompt") {
              prompt(t(lang(), "agent.contextPromptTitle"), typeof current === "object" && current?.prompt ? current.prompt : "", t(lang(), "agent.contextPromptSubtitle"), (input) => {
                saveHarnessOptIn(harnessID, { ...base, prompt: input.trim() || undefined })
                toast.show({ message: t(lang(), "agent.contextPromptSaved"), variant: "success" })
                manage(id)
              })
            } else if (option.value === "deactivate") {
              saveHarnessOptIn(harnessID, { ...base, enabled: false })
              toast.show({ message: t(lang(), "agent.deactivatedToast", { label: definition?.label ?? harnessID }), variant: "success" })
              refresh()
            } else if (option.value === "activate") {
              saveHarnessOptIn(harnessID, { ...base, enabled: true })
              toast.show({ message: t(lang(), "agent.activatedToast", { label: definition?.label ?? harnessID }), variant: "success" })
              refresh()
            } else if (option.value === "remove") {
              dialog.replace(() => (
                <DialogSelect
                  title={t(lang(), "agent.removeOptInTitle", { label: definition?.label ?? harnessID })}
                  description={t(lang(), "agent.removeOptInDesc")}
                  options={[
                    { title: t(lang(), "agent.remove"), value: true },
                    { title: t(lang(), "agent.keep"), value: false },
                  ]}
                  onSelect={(choice) => {
                    if (choice.value === true) saveHarnessOptIn(harnessID, undefined)
                    refresh()
                  }}
                  onCancel={() => manage(id)}
                />
              ))
            } else refresh()
          }}
          onCancel={() => refresh()}
        />
      ))
      return
    }
    if (!entry) {
      dialog.replace(() => (
        <DialogSelect
          title={id}
          description={t(lang(), "agent.markdownNote")}
          options={[{ title: t(lang(), "agent.back"), value: "back" }]}
          onSelect={() => refresh()}
          onCancel={() => refresh()}
        />
      ))
      return
    }
    const pickModel = (title: string, onPick: (model: { providerID: string; model: string } | undefined) => void) => {
      const models = (data.location.model.list(location.ref) ?? []).filter(
        (model) => model.type === undefined || model.type === "chat",
      )
      dialog.replace(() => (
        <DialogSelect
          title={title}
          options={[
            { title: t(lang(), "agent.clear"), value: "__clear__" as const, footer: entry.model ? `${entry.model.providerID}/${entry.model.model}` : t(lang(), "agent.defaultFooter") },
            ...models.map((model) => ({
              title: `${model.providerID}/${model.modelID}`,
              value: `${model.providerID}/${model.modelID}` as const,
            })),
          ]}
          onSelect={(option) =>
            option.value === "__clear__" ? onPick(undefined) : onPick({ providerID: option.value.split("/")[0]!, model: option.value.split("/").slice(1).join("/") })
          }
          onCancel={() => manage(id)}
        />
      ))
    }
    dialog.replace(() => (
      <DialogSelect
        title={id}
        description={entry.description}
        options={[
          { title: t(lang(), "agent.editDescription"), value: "description" },
          { title: t(lang(), "agent.editPrompt"), value: "system" },
          { title: t(lang(), "agent.setModel"), value: "model" },
          { title: t(lang(), "agent.setMode"), value: "mode" },
          ...(entry.disabled
            ? [{ title: t(lang(), "agent.activate"), value: "activate" as const }]
            : [{ title: t(lang(), "agent.deactivate"), value: "deactivate" as const }]),
          { title: t(lang(), "agent.deleteItem"), value: "delete" as const },
          { title: t(lang(), "agent.back"), value: "back" as const },
        ]}
        onSelect={(option) => {
          if (option.value === "description") {
            dialog.replace(() => (
              <DialogPrompt
                title={t(lang(), "agent.descriptionFor", { id })}
                subtitle={t(lang(), "agent.descriptionSubtitle")}
                value={entry.description ?? ""}
                onCancel={() => manage(id)}
                onConfirm={(input) => {
                  saveCustomAgent(id, { ...entry, description: input.trim() || undefined })
                  refresh()
                }}
              />
            ))
          } else if (option.value === "system") {
            dialog.replace(() => (
              <DialogPrompt
                title={t(lang(), "agent.promptFor", { id })}
                subtitle={t(lang(), "agent.promptSubtitle")}
                value={entry.system ?? ""}
                onCancel={() => manage(id)}
                onConfirm={(input) => {
                  saveCustomAgent(id, { ...entry, system: input.trim() || undefined })
                  refresh()
                }}
              />
            ))
          } else if (option.value === "model") {
            pickModel(t(lang(), "agent.modelFor", { id }), (model) => {
              saveCustomAgent(id, { ...entry, model })
              refresh()
            })
          } else if (option.value === "mode") {
            dialog.replace(() => (
              <DialogSelect
                title={t(lang(), "agent.modeFor", { id })}
                description={t(lang(), "agent.modeDesc")}
                options={[
                  { title: t(lang(), "agent.modeAll"), value: "all" as const, footer: entry.mode === "all" ? t(lang(), "agent.current") : undefined },
                  { title: t(lang(), "agent.modePrimary"), value: "primary" as const, footer: entry.mode === "primary" ? t(lang(), "agent.current") : undefined },
                  { title: t(lang(), "agent.modeSubagent"), value: "subagent" as const, footer: entry.mode === "subagent" ? t(lang(), "agent.current") : undefined },
                ]}
                onSelect={(choice) => {
                  saveCustomAgent(id, { ...entry, mode: choice.value })
                  refresh()
                }}
                onCancel={() => manage(id)}
              />
            ))
          } else if (option.value === "activate") {
            saveCustomAgent(id, { ...entry, disabled: undefined })
            refresh()
          } else if (option.value === "deactivate") {
            saveCustomAgent(id, { ...entry, disabled: true })
            refresh()
          } else if (option.value === "delete") {
            dialog.replace(() => (
              <DialogSelect
                title={t(lang(), "agent.deleteTitle", { id })}
                options={[
                  { title: t(lang(), "agent.deleteConfirm"), value: true },
                  { title: t(lang(), "agent.keep"), value: false },
                ]}
                onSelect={(choice) => {
                  if (choice.value === true) saveCustomAgent(id, undefined)
                  refresh()
                }}
                onCancel={() => manage(id)}
              />
            ))
          } else refresh()
        }}
        onCancel={() => refresh()}
      />
    ))
  }

  const activateSetup = (definition: AgentHarness.Definition) => {
    if (!runnable(definition)) {
      toast.show({ message: t(lang(), "harnesses.noContract", { label: definition.label }), variant: "error" })
      return
    }

    dialog.replace(() => (
      <DialogPrompt
        title={t(lang(), "agent.activateTitle", { label: definition.label })}
        subtitle={t(lang(), "agent.activateNameSubtitle")}
        value={definition.label}
        onCancel={() => refresh()}
        onConfirm={(input) => {
          const name = input.trim()
          dialog.replace(() => (
            <DialogPrompt
              title={t(lang(), "agent.activatePromptTitle", { name: name || definition.label })}
              subtitle={t(lang(), "agent.activatePromptSubtitle")}
              onCancel={() => refresh()}
              onConfirm={(promptInput) => {
                saveHarnessOptIn(definition.id, {
                  enabled: true,
                  ...(name && name !== definition.label ? { name } : {}),
                  ...(promptInput.trim() ? { prompt: promptInput.trim() } : {}),
                })
                // A service-shaped harness (Agent Zero) runs in Docker; the
                // server registers it through the bridge, but the container
                // still has to be running — say so rather than pretending
                // activation starts it.
                toast.show({
                  message: definition.service
                    ? t(lang(), "agent.serviceActivatedToast", { label: definition.label })
                    : t(lang(), "agent.subagentActivatedToast", { label: definition.label }),
                  variant: "success",
                })
                refresh()
              }}
            />
          ))
        }}
      />
    ))
  }

  const addAgent = () => {
    dialog.replace(() => (
      <DialogPrompt
        title={t(lang(), "agent.newAgentId")}
        subtitle={t(lang(), "agent.newAgentIdSubtitle")}
        onCancel={() => refresh()}
        onConfirm={(input) => {
          const id = input.trim().toLowerCase()
          if (!/^[a-z][a-z0-9-]*$/.test(id) || isBuiltinAgent(id) || isHarnessAgent(id)) {
            toast.show({ message: t(lang(), "agent.invalidId"), variant: "error" })
            addAgent()
            return
          }
          if (serverAgents().some((agent) => agent.id === id) || readCustomAgents()[id] !== undefined) {
            toast.show({ message: t(lang(), "agent.idExists", { id }), variant: "error" })
            addAgent()
            return
          }
          dialog.replace(() => (
            <DialogPrompt
              title={t(lang(), "agent.descriptionFor", { id })}
              subtitle={t(lang(), "agent.descriptionSubtitle")}
              onCancel={() => refresh()}
              onConfirm={(description) => {
                dialog.replace(() => (
                  <DialogPrompt
                    title={t(lang(), "agent.promptFor", { id })}
                    subtitle={t(lang(), "agent.promptSubtitle")}
                    onCancel={() => refresh()}
                    onConfirm={(system) => {
                      dialog.replace(() => (
                        <DialogSelect
                          title={t(lang(), "agent.modeFor", { id })}
                          description={t(lang(), "agent.modeDesc")}
                          options={[
                            { title: t(lang(), "agent.modeAll"), value: "all" as const },
                            { title: t(lang(), "agent.modePrimary"), value: "primary" as const },
                            { title: t(lang(), "agent.modeSubagent"), value: "subagent" as const },
                          ]}
                          onSelect={(choice) => {
                            const entry: CustomAgentEntry = {
                              mode: choice.value,
                              ...(description.trim() ? { description: description.trim() } : {}),
                              ...(system.trim() ? { system: system.trim() } : {}),
                            }
                            saveCustomAgent(id, entry)
                            toast.show({ message: t(lang(), "agent.created", { id }), variant: "success" })
                            refresh()
                          }}
                          onCancel={() => refresh()}
                        />
                      ))
                    }}
                  />
                ))
              }}
            />
          ))
        }}
      />
    ))
  }

  return (
    <DialogSelect
      title={t(lang(), "agent.title")}
      description={t(lang(), "agent.description")}
      searchInTitle
      titlePlaceholder={t(lang(), "agent.search")}
      options={options()}
      onSelect={(option) => select(option.value)}
      actions={[
        { command: "agent.add", title: t(lang(), "agent.add"), selection: "none", onTrigger: addAgent },
        {
          command: "agent.manage",
          title: t(lang(), "agent.manage"),
          disabled: (option) => option?.value.kind === "discovered",
          onTrigger: (option) => {
            if (option.value.kind === "agent" || option.value.kind === "disabled") manage(option.value.id)
          },
        },
      ]}
      onCancel={() => dialog.clear()}
    />
  )
}
