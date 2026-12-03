import { OpenRouter } from "@openrouter/sdk"

let client: OpenRouter | null = null

export const getOpenRouterClient = () => {
  if (!client) {
    client = new OpenRouter({
      apiKey: process.env.OPENAI_API_KEY!,
      httpReferer: process.env.OPENROUTER_SITE_URL ?? "https://github.com/Maverick-sst/anton",
      appTitle: process.env.OPENROUTER_APP_NAME ?? "Anton",
      serverURL: process.env.OPENROUTER_BASE_URL,
    })
  }

  return client
}
