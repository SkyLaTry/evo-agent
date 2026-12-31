import { Plugin } from "@opencode/plugin/tui"
import { t } from "../../i18n"
import { useConfig } from "../../config"
import { TextAttributes } from "@opentui/core"
import { createMemo, createSignal, Show } from "solid-js"
import { useToast } from "../../ui/toast"
import { SidebarHeading } from "./section"

export function SidebarRlm(props: { context: Plugin.Context; sessionID: string }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const theme = props.context.theme
  const toast = useToast()
  const [hovered, setHovered] = createSignal(false)
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  const rlm = createMemo(() => session()?.metadata?.["evo.rlm"] === true)

  // Click toggles the per-session RLM mode, like the footer chip and /rlm.
  // session.update replaces metadata wholesale, so fetch the freshest copy
  // first instead of merging into a possibly stale client snapshot and
  // dropping keys written in the meantime.
  const toggle = async () => {
    const fresh = await props.context.client.session
      .get({ sessionID: props.sessionID })
      .catch(() => undefined)
    // Never merge into the stale client snapshot: a failed fetch means the
    // update could silently drop keys written meanwhile, so abort instead.
    if (!fresh) {
      toast.show({ message: t(lang(), "sidebar.rlmToggleFailed"), variant: "error" })
      return
    }
    const current = fresh
    await props.context.client.session
      .update({
        sessionID: props.sessionID,
        metadata: { ...(current.metadata ?? {}), "evo.rlm": current.metadata?.["evo.rlm"] !== true },
      })
      .catch(toast.error)
  }

  return (
    <box onMouseOver={() => setHovered(true)} onMouseOut={() => setHovered(false)} onMouseUp={() => void toggle()}>
      <SidebarHeading title="RLM" theme={theme} color={rlm() ? theme.text.feedback.success.base : undefined} />
      <Show
        when={rlm()}
        fallback={
          <text fg={theme.text.muted} attributes={hovered() ? TextAttributes.UNDERLINE : undefined} wrapMode="none">
            <span style={{ fg: theme.text.base, attributes: TextAttributes.BOLD }}>OFF</span> · /rlm
          </text>
        }
      >
        <text fg={theme.text.feedback.success.base} attributes={hovered() ? TextAttributes.UNDERLINE : undefined} wrapMode="none">
          <span style={{ fg: theme.text.feedback.success.base, attributes: TextAttributes.BOLD }}>ON</span> · Code Mode REPL
        </text>
        <text fg={theme.text.muted} wrapMode="none">
          state survives across calls
        </text>
      </Show>
    </box>
  )
}

export default Plugin.define({
  id: "evo.sidebar.rlm",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarRlm context={context} sessionID={props.sessionID} />,
    })
  },
})
