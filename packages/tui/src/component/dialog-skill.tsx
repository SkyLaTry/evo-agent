import { TextAttributes } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { DialogAlert } from "../ui/dialog-alert"
import { createResource, createMemo, createSignal, Match, Switch } from "solid-js"
import { DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { useTheme } from "../context/theme"
import { errorMessage } from "../util/error"
import { useData } from "../context/data"
import { Global } from "@opencode/util/global"
import { execFile } from "node:child_process"
import { cliCommandArgs } from "../util/cli-command"
import path from "path"
import type { LocationRef } from "@opencode/client"
import { useConfig } from "../config"
import { t } from "../i18n"

export type DialogSkillProps = {
  location?: LocationRef
  onSelect: (skill: string) => void
}

export function DialogSkill(props: DialogSkillProps) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dialog = useDialog()
  const data = useData()
  const theme = useTheme()
  dialog.setSize("large")

  const [loadError, setLoadError] = createSignal<unknown>()
  const [focused, setFocused] = createSignal<string>()
  const dimensions = useTerminalDimensions()
  const width = createMemo(() => dimensions().width)

  const [skills] = createResource(() =>
    Promise.resolve()
      .then(async () => {
        const current = data.location.skill.list(props.location)
        if (current) return current
        await data.location.skill.sync(props.location)
        return data.location.skill.list(props.location) ?? []
      })
      // Catch so the rejected resource never reaches the memo below: reading
      // skills() in an errored state re-throws and tears down the dialog.
      .catch((error) => {
        setLoadError(error)
        return undefined
      }),
  )

  const showError = createMemo(() => Boolean(loadError()))

  // Where a skill lives, autodetected from its path: the global config root,
  // the project's .opencode/skills, or anywhere else it was loaded from.
  const projectSkills = createMemo(() => {
    const directory = props.location?.directory ?? undefined
    return directory ? path.join(directory, ".opencode", "skills") : undefined
  })
  const scope = (skillPath: string) => {
    const global = path.join(Global.Path.config, "skills")
    if (skillPath.startsWith(global + path.sep)) return "global"
    const project = projectSkills()
    if (project && skillPath.startsWith(project + path.sep)) return "project"
    return "other"
  }
  const [removing, setRemoving] = createSignal(false)
  const removeSkill = (name: string) => {
    if (removing()) return
    setRemoving(true)
    execFile(process.execPath, cliCommandArgs(["skill", "remove", name]), { timeout: 120_000 }, () => {
      setRemoving(false)
      // The list syncs on location events; nudge it so the row disappears.
      void data.location.skill.sync(props.location)
    })
  }
  const options = createMemo<DialogSelectOption<string>[]>(() => {
    if (showError()) return []
    const list = skills() ?? []
    const maxWidth = Math.max(0, ...list.map((s) => s.name.length))
    return list.map((skill) => ({
      title: skill.name.padEnd(maxWidth),
      description: skill.description?.replace(/\s+/g, " ").trim() || undefined,
      value: skill.id,
      // Scope only when the terminal has columns to spare: a footer steals title
      // columns inside a narrow terminal and would break row clamping.
      footer: width() >= 60 ? scope(skill.path) : undefined,
      onSelect: () => {
        props.onSelect(skill.id)
        dialog.clear()
      },
    }))
  })

  return (
    <DialogSelect
      title={t(lang(), "skill.title")}
      options={options()}
      clippedDescriptionDetail
      renderFilter={!showError() && !skills.loading}
      locked={showError() || skills.loading || removing()}
      footerHints={
        width() >= 60
          ? [
              { title: removing() ? t(lang(), "skill.removingAction") : t(lang(), "skill.removeAction"), label: "ctrl+r", group: "primary" as const },
              { title: t(lang(), "skill.attach"), label: "enter", group: "primary" as const },
            ]
          : []
      }
      bindings={[
        {
          bind: "ctrl+r",
          title: t(lang(), "skill.remove"),
          group: "Skills",
          run: () => {
            const skill = (skills() ?? []).find((item) => item.id === focused())
            if (!skill) return
            dialog.replace(() => (
              <DialogAlert
                title={t(lang(), "skill.remove")}
                message={`evo skill remove ${skill.name} deletes the skill directory (${skill.path}). Removal is permanent; re-add it with /marketplace or evo skill add.`}
                onConfirm={() => {
                  dialog.replace(() => <DialogSkill location={props.location} onSelect={props.onSelect} />)
                  removeSkill(skill.name)
                }}
              />
            ))
          },
        },
      ]}
      onMove={(option) => setFocused(option.value)}
      emptyView={
        <Switch
          fallback={
            <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
              <text fg={theme.text.muted}>{t(lang(), "skill.noSkills")}</text>
            </box>
          }
        >
          <Match when={showError()}>
            <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
              <text fg={theme.text.feedback.error.base} attributes={TextAttributes.BOLD}>
                Could not load skills
              </text>
              <text fg={theme.text.muted}>{errorMessage(loadError())}</text>
              <text fg={theme.text.muted}>{t(lang(), "common.reopenSkills")}</text>
            </box>
          </Match>
          <Match when={skills.loading}>
            <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
              <text fg={theme.text.muted}>{t(lang(), "skill.loading")}</text>
            </box>
          </Match>
        </Switch>
      }
      noMatchView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>{t(lang(), "skill.noFound")}</text>
        </box>
      }
    />
  )
}
