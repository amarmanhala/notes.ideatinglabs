import { accountRequest } from './authClient'
import { LIVE_DEMO_REFINE_PATH } from './liveDemo'
import type { Paragraph, ParagraphBatch, ParagraphResult } from './refinementState'
import { officialLearningResources } from './officialLearningResources'

export async function requestRefinement(paragraph: Paragraph, signal: AbortSignal, userId?: string, liveDemo = false): Promise<ParagraphBatch> {
  const result = await accountRequest<ParagraphBatch>(liveDemo ? LIVE_DEMO_REFINE_PATH : '/api/refine', { paragraphs: [{ id: paragraph.id, text: paragraph.text }] }, { userId, signal })
  if (!Array.isArray(result.paragraphs)) return result
  return { ...result, paragraphs: result.paragraphs.map((item: ParagraphResult) => item.id === paragraph.id
    ? { ...item, resources: officialLearningResources(paragraph.text) }
    : item) }
}
