import { OpenAIChat } from "../protocols/openai-chat.js"
import { Provider } from "../provider.js"
import type { OpenAINativeOptionsInput } from "./openai-options.js"

/**
 * Mammouth.ai — OpenAI-compatible aggregator (chat + embeddings; its image and
 * video models answer through /v1/chat/completions, images arrive as
 * message.images[].image_url). Bearer API key; base https://api.mammouth.ai/v1.
 * Usage is credit/subscription metered (3-hour session quota, monthly cap);
 * 429s are rate-limit signals, not bugs.
 */
export const mammouth = Provider.make({
  id: "mammouth",
  baseURL: "https://api.mammouth.ai/v1",
  auth: Provider.apiKey("MAMMOUTH_API_KEY"),
  apis: {
    language: OpenAIChat.api.with<OpenAINativeOptionsInput>({
      compatibility: { maxTokensField: "max_tokens" },
    }),
  },
})

export type Settings = Provider.SettingsOf<typeof mammouth>

export const model = Provider.entrypoint(mammouth)

export * as Mammouth from "./mammouth.js"