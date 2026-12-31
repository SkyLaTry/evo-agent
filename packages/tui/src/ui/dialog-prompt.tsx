import { TextareaRenderable } from "@opentui/core"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogButtons, DialogFooter, DialogHeader, DialogLayout, useDialog, type DialogSize } from "./dialog"
import { Show, createEffect, createSignal, onMount, type JSX } from "solid-js"
import { Spinner } from "../component/spinner"
import { useConfig, useCursorStyle, useNewDesigns } from "../config"
import { t } from "../i18n"
import { useRenderer } from "@opentui/solid"

export type DialogPromptAction = {
  title: string
  /** Keymap command id, bound while the prompt input is focused and shown in the footer. */
  command: string
  /** Keymap command title, e.g. for help listings. Defaults to `title`. */
  commandTitle?: string
  onTrigger: (prompt: { setValue: (value: string) => void }) => void
}

export type DialogPromptProps = {
  title: string
  size?: DialogSize
  /** Muted line below the title, under the "new-designs" experiment. */
  subtitle?: string
  description?: () => JSX.Element
  placeholder?: string
  value?: string
  busy?: boolean
  busyText?: string
  /** Masks the input as dots (the real text lives in a signal, never on screen). */
  secret?: boolean
  actions?: DialogPromptAction[]
  onConfirm?: (value: string) => void
  onCancel?: () => void
}

export function DialogPrompt(props: DialogPromptProps) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dialog = useDialog()
  const renderer = useRenderer()
  const theme = useTheme().surface("dialog")
  const cursorStyle = useCursorStyle()
  const newDesigns = useNewDesigns()
  const [textareaTarget, setTextareaTarget] = createSignal<TextareaRenderable>()
  const [secretText, setSecretText] = createSignal(props.value ?? "")
  let textarea: TextareaRenderable

  // Secret mode shows only dots; each change to the visible field is read as
  // "typed N chars" or "erased N chars" against the dot count, never as text.
  function onSecretChange() {
    const shown = textarea.plainText
    const previous = "•".repeat(secretText().length)
    if (shown.length > previous.length) setSecretText(secretText() + shown.slice(previous.length))
    else if (shown.length < previous.length) setSecretText(secretText().slice(0, shown.length))
    else return
    textarea.setText("•".repeat(secretText().length))
    textarea.gotoLineEnd()
  }

  function confirm() {
    if (props.busy) return
    props.onConfirm?.(props.secret ? secretText() : textarea.plainText)
  }

  const handle = {
    setValue(value: string) {
      if (props.secret) {
        setSecretText(value)
        textarea.setText("•".repeat(value.length))
      } else {
        textarea.setText(value)
      }
      textarea.gotoLineEnd()
    },
  }

  const extraActions = () =>
    (props.actions ?? []).map((action) => ({
      title: action.title,
      command: action.command,
      disabled: props.busy,
      onTrigger: () => action.onTrigger(handle),
    }))

  Keymap.createLayer(() => ({
    mode: "modal",
    target: textareaTarget,
    enabled: textareaTarget() !== undefined && !props.busy,
    // Dialog form semantics must win over the global managed textarea input layer.
    priority: 1,
    commands: [
      {
        id: "dialog.prompt.submit",
        title: t(lang(), "dialog.submitPrompt"),
        group: "Dialog",
        run: confirm,
      },
      ...(props.actions ?? []).map((action) => ({
        id: action.command,
        title: action.commandTitle ?? action.title,
        group: "Dialog",
        run: () => action.onTrigger(handle),
      })),
    ],
  }))

  Keymap.createLayer(() => ({
    mode: "modal",
    enabled: props.onCancel !== undefined,
    priority: 1,
    commands: [
      {
        bind: "escape",
        title: t(lang(), "agent.back"),
        group: "Dialog",
        run: () => {
          if (renderer.getSelection()) {
            renderer.clearSelection()
            return
          }
          if (!props.busy) props.onCancel?.()
        },
      },
    ],
  }))

  onMount(() => {
    dialog.setSize(props.size ?? "medium")
    setTimeout(() => {
      if (!textarea || textarea.isDestroyed) return
      if (props.busy) return
      textarea.focus()
    }, 1)
    textarea.gotoLineEnd()
  })

  createEffect(() => {
    if (!textarea || textarea.isDestroyed) return
    const traits = props.busy
      ? {
          suspend: true,
          status: "BUSY",
        }
      : {}
    textarea.traits = traits
    if (props.busy) {
      textarea.blur()
      return
    }
    textarea.focus()
  })

  return (
    <DialogLayout
      header={
        <DialogHeader
          title={props.title}
          description={props.subtitle}
          onClose={() => {
            if (!props.busy) (props.onCancel ?? dialog.clear)()
          }}
        />
      }
      buttons={
        newDesigns() ? (
          <DialogButtons buttons={[{ label: "Submit", run: confirm }]} active={0} hints={extraActions()} />
        ) : undefined
      }
      legacyFooter={
        <Show when={!props.busy} fallback={<text fg={theme.text.muted}>processing…</text>}>
          <DialogFooter
            actions={{
              secondary: [{ title: "submit", command: "dialog.prompt.submit", onTrigger: confirm }, ...extraActions()],
            }}
          />
        </Show>
      }
    >
      <box gap={1}>
        {props.description?.()}
        <textarea
          height={1}
          wrapMode="none"
          ref={(val: TextareaRenderable) => {
            textarea = val
            setTextareaTarget(val)
          }}
          initialValue={props.secret ? "•".repeat((props.value ?? "").length) : props.value}
          onContentChange={props.secret ? onSecretChange : undefined}
          placeholder={props.placeholder ?? "Enter text"}
          placeholderColor={theme.text.muted}
          textColor={props.busy ? theme.text.formfield.disabled : theme.text.formfield.base}
          focusedTextColor={props.busy ? theme.text.formfield.disabled : theme.text.formfield.base}
          cursorColor={props.busy ? theme.background.formfield.disabled : theme.text.base}
          cursorStyle={cursorStyle()}
        />
        <Show when={props.busy}>
          <Spinner color={theme.text.muted}>{props.busyText ?? "Working…"}</Spinner>
        </Show>
      </box>
    </DialogLayout>
  )
}
