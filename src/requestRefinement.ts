import { accountRequest } from './authClient'
import type { Paragraph, ParagraphBatch, ParagraphResult } from './refinementState'
import { officialLearningResources } from './officialLearningResources'

export async function requestRefinement(paragraph: Paragraph, signal: AbortSignal, userId?: string): Promise<ParagraphBatch> {
  const result = await accountRequest<ParagraphBatch>('/api/refine', { paragraphs: [{ id: paragraph.id, text: paragraph.text }] }, { userId, signal })
  if (!Array.isArray(result.paragraphs)) return result
  return { ...result, paragraphs: result.paragraphs.map((item: ParagraphResult) => item.id === paragraph.id
    ? { ...item, resources: officialLearningResources(paragraph.text) }
    : item) }
}
