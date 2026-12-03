const MIN_SIMILARITY = 0.06
const MAX_CONTEXT_CHUNKS = 10

type RetrievedChunk = {
  content: string
  pageNumber: number
  section: string | null
  similarity: number
  keywordScore: number
  keywordMatch: boolean
  totalChunks: number
  startChar: number
  endChar: number
}

export const buildPrompt = (chunks: RetrievedChunk[]) => {
  if (chunks.length === 0) return null

  const hasEvidence = chunks.some(
    chunk => chunk.keywordMatch || chunk.similarity >= MIN_SIMILARITY
  )
  if (!hasEvidence) return null

  const totalChunks = chunks[0]?.totalChunks ?? chunks.length
  const relevant =
    totalChunks <= MAX_CONTEXT_CHUNKS
      ? chunks.slice(0, MAX_CONTEXT_CHUNKS)
      : chunks
          .filter(chunk => chunk.keywordMatch || chunk.similarity >= MIN_SIMILARITY)
          .slice(0, MAX_CONTEXT_CHUNKS)

  if (relevant.length === 0) return null

  const context = relevant
    .map((chunk, index) => {
      const section = chunk.section ? ` | ${chunk.section}` : ""
      return `[Source ${index + 1} | Page ${chunk.pageNumber}${section}]\n${chunk.content}`
    })
    .join("\n\n")

  const systemPrompt = `You are Anton, a document assistant. Answer the user's question using only the document excerpts provided with this request.

Rules:
- If the answer is present in the excerpts, answer it directly and completely. Do not claim the information is missing.
- Copy exact values such as names, phone numbers, emails, dates, and amounts exactly as they appear.
- Use the conversation history only to understand references to earlier messages, never as a source of facts.
- Some excerpts may be irrelevant. Ignore irrelevant material.
- If the excerpts do not contain the answer, say: "I couldn't find that in the uploaded document. I can only answer questions about what you've uploaded."
- Never use outside knowledge and never guess.
- Keep answers concise and mention page numbers when useful.`

  return { systemPrompt, context, relevant }
}
