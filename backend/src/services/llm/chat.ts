import type {
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions"
import { getOpenRouterClient } from "./openrouter"

export const CHAT_MODELS = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "baidu/ernie-5.5-flash-preview:free",
] as const

type OpenRouterChatParams = ChatCompletionCreateParamsStreaming & {
  models?: string[]
}

export const streamChatCompletion = async (
  messages: ChatCompletionMessageParam[]
) => {
  const [primaryModel, ...fallbackModels] = CHAT_MODELS

  if (!primaryModel) {
    throw new Error("No chat models configured")
  }

  const params: OpenRouterChatParams = {
    model: primaryModel,
    models: fallbackModels,
    stream: true,
    messages,
  }

  return getOpenRouterClient().chat.completions.create(params)
}
