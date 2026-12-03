import type { Request, Response } from "express"
import type { ChatMessages } from "@openrouter/sdk/models"
import { prisma } from "../lib/prisma"
import { retrieveChunks } from "../services/rag/retrieval"
import { buildPrompt } from "../services/rag/promptBuilder"
import {
  CHAT_MODELS,
  generateChatCompletion,
  streamChatCompletion,
} from "../services/llm/chat"
import { embedQuery } from "../services/llm/embeddings"

const REFUSAL_MESSAGE =
  "I couldn't find that in the uploaded document. I can only answer questions about what you've uploaded."
const EMPTY_RESPONSE_MESSAGE =
  "I couldn't generate an answer from this document. Please try rephrasing your question."
const GREETING_RESPONSE =
  "Hi! Ask me anything about the uploaded document and I'll do my best to help."
const MAX_MESSAGE_LENGTH = 4000

type Citation = {
  pageNumber: number
  startChar: number
  endChar: number
  content: string
}

const isGreeting = (message: string) => {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[!.?,]+$/g, "")

  return /^(hi|hello|hey|yo|thanks|thank you|good morning|good afternoon|good evening)$/.test(
    normalized
  )
}

const startSse = (res: Response) => {
  res.setHeader("Content-Type", "text/event-stream")
  res.setHeader("Cache-Control", "no-cache")
  res.setHeader("Connection", "keep-alive")
  res.setHeader("X-Accel-Buffering", "no")
  res.flushHeaders?.()
}

const writeSse = (res: Response, payload: unknown) => {
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

const saveAssistantMessage = async (chatId: string, content: string) => {
  await prisma.message.create({
    data: { chatId, role: "ASSISTANT", content },
  })
}

const sendSseAnswer = async (
  res: Response,
  chatId: string,
  content: string,
  citations: Citation[] = []
) => {
  startSse(res)
  writeSse(res, { citations })
  writeSse(res, { token: content })
  writeSse(res, { done: true })
  res.end()
  await saveAssistantMessage(chatId, content)
}

export const handleChat = async (req: Request, res: Response) => {
  const user = (req as any).user
  const { message, chatId, fileId } = req.body

  if (
    typeof message !== "string" ||
    typeof chatId !== "string" ||
    typeof fileId !== "string" ||
    !message.trim()
  ) {
    return res.status(400).json({ error: "message, chatId, fileId required" })
  }

  const trimmedMessage = message.trim()
  if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({ error: "Message is too long" })
  }

  if (!user?.id) {
    return res.status(401).json({ error: "Unauthorized" })
  }

  const chat = await prisma.chat.findFirst({
    where: { id: chatId, userId: user.id },
    select: { id: true },
  })
  if (!chat) {
    return res.status(404).json({ error: "Chat not found" })
  }

  const file = await prisma.file.findFirst({
    where: { id: fileId, chatId },
    select: { embeddingStatus: true },
  })
  if (!file) {
    return res.status(404).json({ error: "File not found" })
  }
  if (file.embeddingStatus !== "EMBEDDING_SUCCESSFUL") {
    return res.status(409).json({ error: "Document is still being processed" })
  }

  const historyRows = await prisma.message.findMany({
    where: { chatId },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: { role: true, content: true },
  })
  const history = historyRows.reverse()

  if (isGreeting(trimmedMessage)) {
    await prisma.message.create({
      data: { chatId, content: trimmedMessage, role: "USER" },
    })
    return sendSseAnswer(res, chatId, GREETING_RESPONSE)
  }

  let embedding: number[]
  try {
    embedding = await embedQuery(trimmedMessage)
  } catch (error) {
    console.error("[chat:embedQuery] error:", error)
    return res.status(502).json({ error: "Failed to generate query embedding" })
  }

  let chunks: Awaited<ReturnType<typeof retrieveChunks>>
  try {
    chunks = await retrieveChunks(embedding, fileId, trimmedMessage)
  } catch (error) {
    console.error("[chat:retrieveChunks] error:", error)
    return res.status(502).json({ error: "Failed to search the document" })
  }

  const result = buildPrompt(chunks)

  await prisma.message.create({
    data: { chatId, content: trimmedMessage, role: "USER" },
  })

  if (!result) {
    return sendSseAnswer(res, chatId, REFUSAL_MESSAGE)
  }

  const messages: ChatMessages[] = [
    {
      role: "system",
      content: `${result.systemPrompt}\n\nDocument excerpts:\n${result.context}`,
    },
    ...history.map((m): ChatMessages =>
      m.role === "USER"
        ? { role: "user", content: m.content ?? "" }
        : { role: "assistant", content: m.content ?? "" }
    ),
    { role: "user", content: trimmedMessage },
  ]

  let stream: Awaited<ReturnType<typeof streamChatCompletion>>
  try {
    stream = await streamChatCompletion(messages)
  } catch (error) {
    console.error("[chat:streamChatCompletion] all models failed:", error)
    return res.status(502).json({ error: "Failed to generate response" })
  }

  const citations = result.relevant.map(c => ({
    pageNumber: c.pageNumber,
    startChar: c.startChar,
    endChar: c.endChar,
    content: c.content,
  }))

  startSse(res)
  writeSse(res, { citations })

  let fullResponse = ""

  try {
    for await (const chunk of stream) {
      const token = chunk.choices[0]?.delta?.content ?? ""
      if (token) {
        fullResponse += token
        writeSse(res, { token })
      }
    }
  } catch (error) {
    console.error("[chat:stream] error:", error)
    const hadPartial = fullResponse.trim().length > 0

    if (!hadPartial) {
      try {
        fullResponse = await generateChatCompletion(
          messages,
          CHAT_MODELS.slice(1)
        )
      } catch (fallbackError) {
        console.error("[chat:fallback] error:", fallbackError)
      }
    }

    if (!fullResponse.trim()) {
      fullResponse = EMPTY_RESPONSE_MESSAGE
      writeSse(res, { token: fullResponse })
    } else if (hadPartial) {
      const suffix = "\n\nI hit an error while finishing that answer. Please try again."
      fullResponse += suffix
      writeSse(res, { token: suffix })
    } else {
      writeSse(res, { token: fullResponse })
    }

    writeSse(res, { done: true })
    res.end()
    await saveAssistantMessage(chatId, fullResponse)
    return
  }

  if (!fullResponse.trim()) {
    try {
      fullResponse = await generateChatCompletion(messages, CHAT_MODELS.slice(1))
      writeSse(res, { token: fullResponse })
    } catch (error) {
      console.error("[chat:fallback] error:", error)
    }
  }

  if (!fullResponse.trim()) {
    fullResponse = EMPTY_RESPONSE_MESSAGE
    writeSse(res, { token: fullResponse })
  }

  writeSse(res, { done: true })
  res.end()

  await saveAssistantMessage(chatId, fullResponse)
}

/* ── Chat CRUD ─────────────────────────────────────── */

export const createChat = async (req: Request, res: Response) => {
  const user = (req as any).user
  const { name } = req.body

  if (!name || typeof name !== "string") {
    return res.status(400).json({ error: "name is required" })
  }

  const chat = await prisma.chat.create({
    data: { name, userId: user.id },
  })

  return res.status(201).json({
    chatId: chat.id,
    name: chat.name,
    createdAt: chat.createdAt,
  })
}

export const getChats = async (req: Request, res: Response) => {
  const user = (req as any).user

  const chats = await prisma.chat.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    include: {
      files: { select: { id: true, embeddingStatus: true } },
    },
  })

  return res.json({ chats })
}

export const getChatById = async (req: Request, res: Response) => {
  const user = (req as any).user
  const { id } = req.params as { id: string }

  const chat = await prisma.chat.findUnique({
    where: { id },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
      files: true,
    },
  })

  if (!chat) {
    return res.status(404).json({ error: "Chat not found" })
  }

  if (chat.userId !== user.id) {
    return res.status(403).json({ error: "Forbidden" })
  }

  return res.json({
    chat: { id: chat.id, name: chat.name },
    messages: chat.messages,
    file: chat.files[0] ?? null,
  })
}

export const deleteChat = async (req: Request, res: Response) => {
  const user = (req as any).user
  const { id } = req.params as { id: string }

  const chat = await prisma.chat.findUnique({ where: { id } })

  if (!chat) {
    return res.status(404).json({ error: "Chat not found" })
  }

  if (chat.userId !== user.id) {
    return res.status(403).json({ error: "Forbidden" })
  }

  await prisma.chat.delete({ where: { id } })

  return res.json({ success: true })
}