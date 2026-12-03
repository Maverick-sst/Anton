import type { ChatMessages } from "@openrouter/sdk/models"
import { getOpenRouterClient } from "./openrouter"

export const CHAT_MODELS = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "baidu/ernie-5.5-flash-preview:free",
] as const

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
      messages,
    },
  })
}
