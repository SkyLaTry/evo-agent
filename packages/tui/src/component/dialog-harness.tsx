import type { Proposal, Refinement } from "@opencode/schema/harness"
import { Definition } from "@opencode/schema/harness"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { useClient } from "../context/client"
import { useLocation } from "../context/location"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { useConfig } from "../config"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { getScrollAcceleration } from "../util/scroll"
import { rpcMessage } from "../util/rpc"
import {
  DialogFooter,
  DialogHeader,
  DialogLayout,
  useDialog,
  type DialogFooterAction,
} from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { t } from "../i18n"

function useHarnessRpc() {
  const client = useClient()
  const location = useLocation()
  return {
    call: client.api.rpc(Definition),
    options: () => ({ location: { directory: location.current?.directory } }),
  }
}

/** Approval for one refine proposal, with a way into the rollback history. */
export function DialogHarnessProposal(props: { sessionID: string; proposal: Proposal; baseline: string }) {
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const config = useConfig().data
  const lang = () => config.language
  const rpc = useHarnessRpc()
  const maxHeight = createMemo(() =>
    Math.max(4, Math.min(Math.floor(dimensions().height * 0.5), dimensions().height - 12)),
  )
  const apply = () => {
    void rpc
      .call.apply(
        { sessionID: props.sessionID, proposal: props.proposal, baseline: props.baseline },
        rpc.options(),
      )
      .then(() => {
        toast.show({ variant: "success", message: t(lang(), "harness.updated") })
        dialog.clear()
      })
      .catch((error) => toast.show({ variant: "error", title: t(lang(), "harness.couldNotApply"), message: rpcMessage(error) }))
  }
  const history = () => {
    void rpc
      .call.history({ sessionID: props.sessionID }, rpc.options())
      .then((items) => dialog.replace(() => <DialogHarnessHistory sessionID={props.sessionID} items={items} />))
      .catch((error) => toast.show({ variant: "error", title: t(lang(), "harness.couldNotReadHistory"), message: rpcMessage(error) }))
  }
  const actions = createMemo((): DialogFooterAction[] => [
    { title: t(lang(), "harness.actionApply"), key: "a", onTrigger: apply },
    { title: t(lang(), "harness.actionHistory"), key: "h", onTrigger: history },
    { title: t(lang(), "harness.actionCancel"), key: "esc", onTrigger: () => dialog.clear() },
  ])
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "a", title: t(lang(), "harness.keyApply"), group: "Dialog", run: apply },
      { bind: "h", title: t(lang(), "harness.keyHistory"), group: "Dialog", run: history },
    ],
  }))
  const actionColor = (action: Proposal["edits"][number]["action"]) =>
    action === "create"
      ? theme.text.feedback.success.base
      : action === "delete"
        ? theme.text.feedback.error.base
        : theme.text.feedback.warning.base

  return (
    <DialogLayout
      header={<DialogHeader title={t(lang(), "harness.proposalTitle")} />}
      footer={{ actions: { primary: actions() } }}
      legacyFooter={<DialogFooter actions={{ primary: actions() }} />}
    >
      <scrollbox
        maxHeight={maxHeight()}
        contentOptions={{ minHeight: 0 }}
        scrollbarOptions={{ visible: false }}
        scrollAcceleration={getScrollAcceleration(config)}
      >
        <box gap={1}>
          <text fg={theme.text.base} wrapMode="word">
            <b>{props.proposal.summary}</b>
          </text>
          <text fg={theme.text.muted} wrapMode="word">
            {props.proposal.rationale}
          </text>
          <text fg={theme.text.muted} wrapMode="word">
            {t(lang(), "harness.expected")} {props.proposal.expectedOutcome}
          </text>
          <text fg={theme.text.muted}>
            {t(lang(), "harness.scope")} {props.proposal.scope} · {props.proposal.edits.length}{" "}
            {props.proposal.edits.length === 1 ? t(lang(), "harness.edit") : t(lang(), "harness.edits")}
          </text>
          <For each={props.proposal.edits}>
            {(edit) => (
              <box>
                <text wrapMode="none" truncate>
                  <span style={{ fg: actionColor(edit.action) }}>{edit.action.toUpperCase()}</span>{" "}
                  <b>{edit.kind}</b> {edit.title ?? edit.id ?? ""}
                </text>
                <Show when={edit.reason}>
                  <text fg={theme.text.muted} wrapMode="word">
                    {edit.reason}
                  </text>
                </Show>
                <Show when={edit.content ?? edit.id}>
                  <text fg={theme.text.muted} wrapMode="word">
                    {(edit.content ?? edit.id ?? "").slice(0, 600)}
                  </text>
                </Show>
              </box>
            )}
          </For>
        </box>
      </scrollbox>
      <text fg={theme.text.muted}>{t(lang(), "harness.applyWrites", { scope: props.proposal.scope })}</text>
    </DialogLayout>
  )
}

/** Past refinements; picking one asks before rolling it back. */
export function DialogHarnessHistory(props: { sessionID: string; items?: readonly Refinement[] }) {
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const config = useConfig().data
  const lang = () => config.language
  const rpc = useHarnessRpc()
  const [items, setItems] = createSignal<readonly Refinement[] | undefined>(props.items)
  const [loading, setLoading] = createSignal(props.items === undefined)
  onMount(() => {
    if (props.items !== undefined) return
    void rpc.call
      .history({ sessionID: props.sessionID }, rpc.options())
      .then(setItems)
      .catch((error) =>
        toast.show({ variant: "error", title: t(lang(), "harness.couldNotReadHistory"), message: rpcMessage(error) }),
      )
      .finally(() => setLoading(false))
  })
  const confirm = (item: Refinement) => {
    dialog.replace(() => (
      <DialogSelect
        title={t(lang(), "harness.rollBackTitle")}
        options={[
          { title: t(lang(), "harness.rollBack"), value: "rollback" as const, footer: item.id },
          { title: t(lang(), "harness.cancel"), value: "cancel" as const },
        ]}
        onSelect={(option) => {
          if (option.value === "cancel") {
            dialog.clear()
            return
          }
          void rpc.call
            .rollback({ sessionID: props.sessionID, refinementID: item.id }, rpc.options())
            .then(() => {
              toast.show({ variant: "success", message: t(lang(), "harness.rolledBack", { id: item.id }) })
              dialog.clear()
            })
            .catch((error) => toast.show({ variant: "error", title: t(lang(), "harness.rollbackFailed"), message: rpcMessage(error) }))
        }}
      />
    ))
  }
  return (
    <DialogSelect
      title={t(lang(), "harness.historyTitle")}
      searchInTitle
      titlePlaceholder={t(lang(), "harness.searchRefinements")}
      options={(items() ?? []).toReversed().map((item) => ({
        title: item.summary ?? item.id,
        value: item,
        category: item.scope ?? "local",
        footer: [
          item.trigger,
          item.created_at.slice(0, 16).replace("T", " "),
          `${item.edits.length} ${item.edits.length === 1 ? t(lang(), "harness.edit") : t(lang(), "harness.edits")}`,
          item.rollbackOf ? t(lang(), "harness.rollbackOf", { id: item.rollbackOf }) : undefined,
        ]
          .filter(Boolean)
          .join(" · "),
      }))}
      onSelect={(option) => confirm(option.value)}
      emptyView={
        <box paddingLeft={2} paddingRight={2}>
          <text fg={theme.text.muted}>{loading() ? t(lang(), "harness.loading") : t(lang(), "harness.noneYet")}</text>
        </box>
      }
    />
  )
}
