import { createEffect, createSignal } from "solid-js"
import { useData } from "../context/data"
import { useToast } from "../ui/toast"
import { useConfig } from "../config"
import { t } from "../i18n"

type RefinedStamp = { id?: string; editCount?: number; scope?: string; trigger?: string }

/**
 * Toasts every harness refinement applied to the viewed session — manual and
 * auto alike — keyed by the refinement id so each apply notifies exactly once.
 * The stamp rides session metadata (`evo.harness.refined`), written by the
 * harness plugin on every successful apply; `/harness` history stays the
 * source of truth.
 */
export function HarnessRefineNotifier(props: { sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const toast = useToast()
  const data = useData()
  const [notified, setNotified] = createSignal<string | undefined>(undefined)
  createEffect(() => {
    const sessionID = props.sessionID
    if (!sessionID) return
    const stamp: unknown = data.session.get(sessionID)?.metadata?.["evo.harness.refined"]
    if (!stamp || typeof stamp !== "object") return
    const { id, editCount, scope, trigger } = stamp as RefinedStamp
    if (typeof id !== "string" || id === notified()) return
    setNotified(id)
    const edits = typeof editCount === "number" ? editCount : 0
    toast.show({
      variant: "success",
      message: `Refined harness · ${edits} ${edits === 1 ? t(lang(), "refine.editOne") : t(lang(), "refine.editMany")} · ${scope ?? t(lang(), "refine.local")}${trigger === "auto" ? ` · ${t(lang(), "refine.auto")}` : ""}`,
    })
  })
  return null
}