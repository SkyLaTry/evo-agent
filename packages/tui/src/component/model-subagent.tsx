import { useClient } from "../context/client"
import { useData } from "../context/data"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useConfig } from "../config"
import { useToast } from "../ui/toast"
import { t } from "../i18n"

type ModelChoice = { providerID: string; modelID: string }

/**
 * The model dialog's "use for subagents" action and its scope picker.
 * Session metadata wins for one session; the global setting covers all.
 */
export function useSubagentModelAction(input: { sessionID?: string }) {
  const dialog = useDialog()
  const data = useData()
  const client = useClient()
  const config = useConfig()
  const lang = () => config.data.language
  const toast = useToast()

  const choose = (choice: ModelChoice | undefined) => {
    if (!choice) return
    const reference = `${choice.providerID}/${choice.modelID}`
    const sessionID = input.sessionID
    const currentSession = sessionID ? data.session.get(sessionID)?.metadata?.["evo.subagent"] : undefined
    const currentGlobal = config.data.subagent?.model
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "model.subagent")}
        options={[
          ...(sessionID
            ? [
                {
                  title: t(lang(), "subagentModel.thisSession"),
                  value: "session" as const,
                  footer: typeof currentSession === "string" ? currentSession : "default",
                },
              ]
            : []),
          { title: t(lang(), "subagentModel.allSessions"), value: "global" as const, footer: currentGlobal ?? t(lang(), "subagentModel.default") },
          ...(sessionID && typeof currentSession === "string"
            ? [{ title: t(lang(), "subagentModel.clearSession"), value: "clear-session" as const }]
            : []),
          ...(currentGlobal ? [{ title: t(lang(), "subagentModel.clearGlobal"), value: "clear-global" as const }] : []),
        ]}
        onSelect={(scope) => {
          if (scope.value === "session" && sessionID) {
            void client.api.session
              .update({
                sessionID,
                metadata: { ...(data.session.get(sessionID)?.metadata ?? {}), "evo.subagent": reference },
              })
              .catch(toast.error)
          } else if (scope.value === "global") {
            void config
              .update((draft) => {
                draft.subagent = { ...draft.subagent, model: reference }
              })
              .catch(toast.error)
          } else if (scope.value === "clear-session" && sessionID) {
            const metadata = { ...(data.session.get(sessionID)?.metadata ?? {}) }
            delete metadata["evo.subagent"]
            void client.api.session.update({ sessionID, metadata }).catch(toast.error)
          } else if (scope.value === "clear-global") {
            void config
              .update((draft) => {
                if (draft.subagent) delete draft.subagent.model
              })
              .catch(toast.error)
          }
          dialog.clear()
        }}
      />
    ))
  }

  return {
    command: "model.dialog.subagent",
    title: t(lang(), "modelSubagent.use"),
    onTrigger: (option: DialogSelectOption<ModelChoice> | undefined) => choose(option?.value),
  }
}
