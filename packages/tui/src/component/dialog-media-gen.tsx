import { createSignal, onMount } from "solid-js"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { DialogSelect } from "../ui/dialog-select"
import { DialogPrompt } from "../ui/dialog-prompt"
import { useDialog } from "../ui/dialog"
import { useToast } from "../ui/toast"
import { useConfig } from "../config"
import { t } from "../i18n"
import {
  detectedMediaModels,
  mammouthKey,
  mammouthUsage,
  mammouthChatCompletion,
  type MediaModel,
} from "../media/capabilities"

/** Saved media lands in the cwd with a timestamped name; the toast names the path. */
async function saveMedia(bytes: Uint8Array, ext: string): Promise<string> {
  const target = path.join(process.cwd(), `evo-${Date.now()}.${ext}`)
  await writeFile(target, bytes)
  return target
}

function dataUrlToBytes(url: string): { bytes: Uint8Array; ext: string } | undefined {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(url)
  if (!match) return undefined
  const mime = match[1] ?? ""
  const ext = mime.includes("png") ? "png" : mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("webp") ? "webp" : mime.includes("mp4") ? "mp4" : "bin"
  return { bytes: Buffer.from(match[2] ?? "", "base64"), ext }
}

/**
 * /image-gen and /video-gen: detect the media models the configured Mammouth
 * key unlocks, show its metered usage, and generate on explicit request. Video
 * model response shapes are undocumented upstream, so the video path reports
 * what actually came back instead of pretending a schema.
 */
export function DialogMediaGen(props: { kind: "image" | "video" }) {
  const langConfig = useConfig()
  const lang = () => langConfig.data.language
  const dialog = useDialog()
  const toast = useToast()
  const key = mammouthKey()
  const models = () => detectedMediaModels().filter((model) => model.kind === props.kind)
  const [usage, setUsage] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)

  onMount(() => {
    if (!key) return
    void mammouthUsage(key).then((info) =>
      setUsage(
        info.error
          ? `usage check failed: ${info.error}`
          : `credits ${info.credits ?? "?"}${info.limit ? ` · limit ${info.limit}` : ""}`,
      ),
    )
  })

  const generate = async (model: MediaModel, prompt: string) => {
    if (!key) return
    setBusy(true)
    try {
      const result = await mammouthChatCompletion(key, model.id, prompt)
      if (props.kind === "image") {
        const url = result.images[0]
        if (!url) throw new Error(`${model.id} returned no image payload`)
        const data = dataUrlToBytes(url)
        const saved = data
          ? await saveMedia(data.bytes, data.ext)
          : await (async () => {
              const response = await fetch(url)
              if (!response.ok) throw new Error(`image fetch HTTP ${response.status}`)
              const bytes = new Uint8Array(await response.arrayBuffer())
              return saveMedia(bytes, url.includes(".png") ? "png" : "bin")
            })()
        toast.show({ message: t(lang(), "mediaGen.saved", { file: saved }), variant: "success" })
        dialog.clear()
        return
      }
      const url = result.videos[0]
      if (!url) {
        toast.show({
          message: t(lang(), "mediaGen.noVideoPayload", { model: model.id }),
          variant: "error",
        })
        return
      }
      const data = dataUrlToBytes(url)
      const saved = data
        ? await saveMedia(data.bytes, data.ext)
        : await (async () => {
            const response = await fetch(url)
            if (!response.ok) throw new Error(`video fetch HTTP ${response.status}`)
            const bytes = new Uint8Array(await response.arrayBuffer())
            return saveMedia(bytes, "mp4")
          })()
      toast.show({ message: t(lang(), "mediaGen.saved", { file: saved }), variant: "success" })
      dialog.clear()
    } catch (error) {
      toast.show({
        title: props.kind === "image" ? t(lang(), "mediaGen.imageFailed") : t(lang(), "mediaGen.videoFailed"),
        message: error instanceof Error ? error.message : String(error),
        variant: "error",
      })
    } finally {
      setBusy(false)
    }
  }

  const pickModel = (model: MediaModel) => {
    dialog.replace(() => (
      <DialogPrompt
        title={`${props.kind === "image" ? "Image" : "Video"} · ${model.label}`}
        subtitle={usage() ?? undefined}
        placeholder={props.kind === "image" ? "Describe the image to generate…" : "Describe the video to generate…"}
        busy={busy()}
        busyText="generating…"
        onConfirm={(value) => {
          const prompt = value.trim()
          if (!prompt) return
          void generate(model, prompt)
        }}
        onCancel={() => dialog.clear()}
      />
    ))
  }

  if (!key) {
    return (
      <DialogSelect
        title={`Mammouth ${props.kind} generation`}
        description="No Mammouth key detected"
        options={[]}
        emptyView={
          <text>
            Set MAMMOUTH_API_KEY (env) or add providers.mammouth to opencode.json, then restart EVO.
          </text>
        }
        onCancel={() => dialog.clear()}
      />
    )
  }

  return (
    <DialogSelect
      title={`Mammouth ${props.kind} models`}
      description={usage() ?? "usage unknown"}
      options={models().map((model) => ({ title: model.label, value: model }))}
      onSelect={(option) => pickModel(option.value as MediaModel)}
      onCancel={() => dialog.clear()}
    />
  )
}