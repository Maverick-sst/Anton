import OpenAI from "openai"

const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

let client: OpenAI | null = null

export const getOpenRouterClient = () => {
  if (!client) {
    client = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY!,
      baseURL: process.env.OPENROUTER_BASE_URL ?? DEFAULT_OPENROUTER_BASE_URL,
    })
  }

  return client
}
