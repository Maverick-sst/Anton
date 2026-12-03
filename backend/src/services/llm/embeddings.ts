import { getOpenRouterClient } from "./openrouter"

export const EMBEDDING_MODEL = "nvidia/nemotron-3.5-embed-1b:free"
export const EMBEDDING_DIMENSIONS = 1536

const QUERY_PREFIX = "query: "
const PASSAGE_PREFIX = "passage: "

const normalize = (vector: number[]) => {
  const magnitude = Math.sqrt(
    vector.reduce((sum, value) => sum + value * value, 0)
  )

  if (magnitude === 0) return vector

  return vector.map(value => value / magnitude)
}

const fitToSchemaDimension = (vector: number[]) => {
  if (vector.length < EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding dimension ${vector.length} is smaller than required ${EMBEDDING_DIMENSIONS}`
    )
  }

  return normalize(vector.slice(0, EMBEDDING_DIMENSIONS))
}

const embed = async (inputs: string[]) => {
  const response = await getOpenRouterClient().embeddings.generate({
    requestBody: {
      model: EMBEDDING_MODEL,
      input: inputs,
    },
  })

  if (typeof response === "string") {
    throw new Error(`Unexpected embeddings response: ${response}`)
  }

  return response.data
    .slice()
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map(item => {
      if (typeof item.embedding === "string") {
        throw new Error("Expected float embeddings, received base64")
      }

      return fitToSchemaDimension(item.embedding)
    })
}

export const embedQuery = async (text: string) => {
  const [embedding] = await embed([`${QUERY_PREFIX}${text}`])

  if (!embedding) {
    throw new Error("Failed to generate query embedding")
  }

  return embedding
}

export const embedDocuments = async (texts: string[]) => {
  return embed(texts.map(text => `${PASSAGE_PREFIX}${text}`))
}
