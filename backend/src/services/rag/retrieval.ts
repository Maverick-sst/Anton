import { prisma } from "../../lib/prisma"

const CANDIDATE_LIMIT = 24
const RRF_K = 60

export const retrieveChunks = async (
  embedding: number[],
  fileId: string,
  query: string,
  topK: number = 10
) => {
  const vector = JSON.stringify(embedding)

  const results = await prisma.$queryRaw`
    WITH vector_hits AS (
      SELECT id,
             1 - (embedding <=> ${vector}::vector) AS similarity,
             ROW_NUMBER() OVER (ORDER BY embedding <=> ${vector}::vector) AS vector_rank
      FROM "DocumentChunk"
      WHERE "fileId" = ${fileId}
        AND embedding IS NOT NULL
      ORDER BY embedding <=> ${vector}::vector
      LIMIT ${CANDIDATE_LIMIT}
    ),
    keyword_hits AS (
      SELECT id,
             ts_rank_cd(
               to_tsvector('english', content),
               websearch_to_tsquery('english', ${query})
             ) AS keyword_score,
             ROW_NUMBER() OVER (
               ORDER BY ts_rank_cd(
                 to_tsvector('english', content),
                 websearch_to_tsquery('english', ${query})
               ) DESC
             ) AS keyword_rank
      FROM "DocumentChunk"
      WHERE "fileId" = ${fileId}
        AND to_tsvector('english', content) @@ websearch_to_tsquery('english', ${query})
      ORDER BY keyword_score DESC
      LIMIT ${CANDIDATE_LIMIT}
    ),
    candidates AS (
      SELECT id FROM vector_hits
      UNION
      SELECT id FROM keyword_hits
    ),
    document_stats AS (
      SELECT COUNT(*)::int AS total_chunks
      FROM "DocumentChunk"
      WHERE "fileId" = ${fileId}
        AND embedding IS NOT NULL
    )
    SELECT d.id,
           d.content,
           d."pageNumber",
           d.section,
           d."chunkIndex",
           d."startChar",
           d."endChar",
           COALESCE(v.similarity, 0) AS similarity,
           COALESCE(k.keyword_score, 0) AS "keywordScore",
           (k.id IS NOT NULL) AS "keywordMatch",
           (SELECT total_chunks FROM document_stats) AS "totalChunks",
           (
             COALESCE(1.0 / (${RRF_K} + v.vector_rank), 0) +
             COALESCE(1.0 / (${RRF_K} + k.keyword_rank), 0)
           ) AS score
    FROM candidates c
    JOIN "DocumentChunk" d ON d.id = c.id
    LEFT JOIN vector_hits v ON v.id = c.id
    LEFT JOIN keyword_hits k ON k.id = c.id
    ORDER BY score DESC, similarity DESC
    LIMIT ${topK}
  `

  return results as {
    id: string
    content: string
    pageNumber: number
    section: string | null
    chunkIndex: number
    similarity: number
    keywordScore: number
    keywordMatch: boolean
    totalChunks: number
    score: number
    startChar: number
    endChar: number
  }[]
}
