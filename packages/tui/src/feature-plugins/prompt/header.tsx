import { Plugin } from "@opencode/plugin/tui"
import { Show } from "solid-js"
import { createGoal, GoalStatus } from "./goal"

/** Goal state above the input, at the top-right inside the composer frame. */
export function PromptHeader(props: { context: Plugin.Context; sessionID?: string }) {
  const goal = createGoal(props.context, () => props.sessionID)
  return (
    <Show when={goal()}>
      <box flexDirection="row" justifyContent="flex-end">
        <GoalStatus context={props.context} sessionID={props.sessionID ?? ""} goal={goal} />
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "evo.prompt.header",
  setup(context) {
    context.ui.slot({
      append: "prompt.header",
      render: (props) => <PromptHeader context={context} sessionID={props.sessionID} />,
    })
  },
})
