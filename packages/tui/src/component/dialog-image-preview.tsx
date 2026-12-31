import { useTerminalDimensions } from "../util/terminal-dimensions"
import { createMemo, createSignal } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { createMediaSource } from "./media-source"
import { useConfig } from "../config"
import { t } from "../i18n"

type ImagePreviewItem = Readonly<{
  uri: string
  mention?: Readonly<{ text: string }>
}>

export function DialogImagePreview(props: { images: readonly ImagePreviewItem[]; initial: number }) {
  const dialog = useDialog()
  const config = useConfig()
  const lang = () => config.data.language
  const dimensions = useTerminalDimensions()
  const theme = useTheme().surface("dialog")
  const [index, setIndex] = createSignal(Math.max(0, Math.min(props.images.length - 1, props.initial)))
  const current = createMemo(() => props.images[index()])
  const media = createMediaSource(() => current().uri)
  const imageHeight = createMemo(() => Math.max(3, dimensions().height - 8))

  dialog.setSize("xlarge")
  dialog.setCentered(true)

  function move(direction: number) {
    if (props.images.length < 2) return
    setIndex((value) => (value + direction + props.images.length) % props.images.length)
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "left", title: t(lang(), "image.prev"), group: "Dialog", run: () => move(-1) },
      { bind: "right", title: t(lang(), "image.next"), group: "Dialog", run: () => move(1) },
    ],
  }))

  return (
    <DialogLayout
      id="prompt-image-viewer"
      header={<DialogHeader title={t(lang(), "image.counter", { i: index() + 1, n: props.images.length })} />}
      footer={{
        actions: {
          primary:
            props.images.length > 1
              ? [
                  { title: t(lang(), "image.prevAction"), key: "←", onTrigger: () => move(-1) },
                  { title: t(lang(), "image.nextAction"), key: "→", onTrigger: () => move(1) },
                ]
              : [],
        },
        get children() {
          return (
            <text fg={media.failed() ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none" truncate>
              {media.failed() ? t(lang(), "image.noPreview") : (current().mention?.text ?? t(lang(), "image.fallback", { i: index() + 1 }))}
            </text>
          )
        },
      }}
      legacyFooter={
        <box flexDirection="row" justifyContent="space-between">
          <text fg={theme.text.muted} onMouseUp={() => move(-1)}>
            {props.images.length > 1 ? t(lang(), "image.legacyPrev") : ""}
          </text>
          <text fg={media.failed() ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none" truncate>
            {media.failed() ? t(lang(), "image.noPreview") : (current().mention?.text ?? t(lang(), "image.fallback", { i: index() + 1 }))}
          </text>
          <text fg={theme.text.muted} onMouseUp={() => move(1)}>
            {props.images.length > 1 ? t(lang(), "image.legacyNext") : ""}
          </text>
        </box>
      }
    >
      <image
        id="prompt-image-viewer-image"
        source={media.source()}
        fit="fit"
        protocol="auto"
        width="100%"
        height={imageHeight()}
        onError={media.onError}
      />
    </DialogLayout>
  )
}
