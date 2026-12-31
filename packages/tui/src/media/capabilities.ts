/**
 * Provider media-generation capabilities (Mammouth and friends): what the
 * system detects as available beyond chat, from the key the user has
 * configured, plus the documented model rows and quota shape. Video model
 * response shapes are not publicly documented by Mammouth, so video generation
 * probes at use time and reports honestly instead of assuming a schema.
 */
export type MediaKind = "image" | "video"

export type MediaModel = {
  readonly provider: "mammouth"
  readonly kind: MediaKind
  readonly id: string
  readonly label: string
}

/** Mammouth documents these media models; chat completions carry the payloads. */
export const MAMMOUTH_IMAGE_MODELS = [
  { id: "gpt-image-2", label: "GPT Image 2" },
  { id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1" },
  { id: "grok-imagine-image-2.0", label: "Grok Imagine Image 2.0" },
  { id: "recraft-v4.1", label: "Recraft V4.1" },
] as const

export const MAMMOUTH_VIDEO_MODELS = [
  { id: "grok-imagine-video-1.5-lite", label: "Grok Imagine Video 1.5 Lite" },
  { id: "veo-3.1-lite", label: "Veo 3.1 Lite" },
  { id: "kling-2.5-turbo-pro", label: "Kling 2.5 Turbo Pro" },
] as const

export const MAMMOUTH_BASE_URL = "https://api.mammouth.ai/v1"

/** Mammouth keys follow the ai-package convention: an env var (like every other provider). */
export function mammouthKey(): string | undefined {
  const fromEnv = process.env.MAMMOUTH_API_KEY
  return fromEnv && fromEnv.length > 0 ? fromEnv : undefined
}

/** Mammouth metering: subscription tiers carry a 3-hour usage limit; credits top up. */
export type MammouthUsage = {
  readonly credits?: number
  readonly limit?: string
  readonly error?: string
}

export async function mammouthUsage(key: string): Promise<MammouthUsage> {
  try {
    const response = await fetch("https://api.mammouth.ai/key/info", {
      headers: { authorization: `Bearer ${key}` },
    })
    if (!response.ok) return { error: `HTTP ${response.status}` }
    const body = (await response.json()) as Record<string, unknown>
    const credits = body.credits ?? body.balance ?? body.remaining
    return {
      credits: typeof credits === "number" ? credits : undefined,
      limit: typeof body.limit === "string" ? body.limit : typeof body.quota === "string" ? body.quota : undefined,
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** Detected media models for the configured Mammouth key, in kind order. */
export function detectedMediaModels(): readonly MediaModel[] {
  if (!mammouthKey()) return []
  return [
    ...MAMMOUTH_IMAGE_MODELS.map((model) => ({ provider: "mammouth" as const, kind: "image" as const, ...model })),
    ...MAMMOUTH_VIDEO_MODELS.map((model) => ({ provider: "mammouth" as const, kind: "video" as const, ...model })),
  ]
}

/**
 * Chat-completions media call: Mammouth answers image models with
 * message.images[].image_url.url (data or http); video models have no
 * documented shape, so this extracts defensively and returns what it found.
 */
export async function mammouthChatCompletion(
  key: string,
  model: string,
  prompt: string,
): Promise<{ images: string[]; videos: string[]; raw: string }> {
  const response = await fetch(`${MAMMOUTH_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], stream: false }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Mammouth ${model}: HTTP ${response.status} ${text.slice(0, 200)}`)
  const body = JSON.parse(text) as {
    choices?: { message?: { content?: unknown; images?: { image_url?: { url?: string } }[] } }[]
  }
  const message = body.choices?.[0]?.message
  const images = (message?.images ?? []).map((image) => image.image_url?.url).filter((url): url is string => !!url)
  const content = typeof message?.content === "string" ? message.content : ""
  // Video, if the model answers inline at all, arrives as URLs in the content
  // or a videos array; scan both shapes without assuming either.
  const bodyAny = body as Record<string, unknown>
  const videosField = bodyAny.videos ?? (message as Record<string, unknown> | undefined)?.videos
  const videos = Array.isArray(videosField)
    ? videosField.map((entry) => (typeof entry === "string" ? entry : (entry as { url?: string })?.url)).filter((url): url is string => !!url)
    : []
  return { images, videos, raw: content || text }
}