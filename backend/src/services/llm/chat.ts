import type { ChatMessages } from "@openrouter/sdk/models"
import { getOpenRouterClient } from "./openrouter"

export const CHAT_MODELS = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "openrouter/free",
] as const

const MAX_TOKENS = 1500

export const streamChatCompletion = async (messages: ChatMessages[]) => {
  const [primaryModel, ...fallbackModels] = CHAT_MODELS

  if (!primaryModel) {
    throw new Error("No chat models configured")
  }

  return getOpenRouterClient().chat.send({
    chatRequest: {
      model: primaryModel,
      models: fallbackModels,
      stream: true,
      temperature: 0,
      maxTokens: MAX_TOKENS,
      messages,
    },
  })
}

export const generateChatCompletion = async (
  messages: ChatMessages[],
  models: readonly string[] = CHAT_MODELS
) => {
  let lastError: unknown

  for (const model of models) {
    try {
      const response = await getOpenRouterClient().chat.send({
        chatRequest: {
          model,
          stream: false,
          temperature: 0,
          maxTokens: MAX_TOKENS,
          messages,
        },
      })

      if (typeof response === "string") continue

      const content = response.choices?.[0]?.message?.content
      if (typeof content === "string" && content.trim()) {
        return content
      }
    } catch (error) {
      lastError = error
    }
  }

  throw lastError ?? new Error("All models returned empty responses")
}
