import { createContext, useContext, type ParentProps } from "solid-js"

const Context = createContext<() => boolean>()

/** Whether the right-pane sidebar owns keyboard input. */
export function SidebarFocusProvider(props: ParentProps<{ focused: boolean }>) {
  return <Context.Provider value={() => props.focused}>{props.children}</Context.Provider>
}

export function useSidebarFocused() {
  return useContext(Context) ?? (() => false)
}
