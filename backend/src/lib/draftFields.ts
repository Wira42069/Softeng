import type { Prisma } from '@prisma/client'
import { prisma } from './prisma.js'
import { FREE_DRAFT_LIMIT } from './plans.js'
import { countWords } from './shared/convert.js'
import { isCitationStyle, isWorkflowStage, type TipTapDoc } from './shared/types.js'

const clip = (value: string, max: number) => value.trim().slice(0, max)

export interface DraftFieldsResult {
  data: Prisma.DraftUpdateInput
  error?: string
}

// Reads the metadata fields a client may change on a draft. Only fields that are present are
// returned, so a PATCH that sends one field never resets the others.
export function parseDraftFields(body: unknown): DraftFieldsResult {
  const b = (body ?? {}) as Record<string, unknown>
  const data: Prisma.DraftUpdateInput = {}

  if (b.title !== undefined) data.title = (typeof b.title === 'string' ? clip(b.title, 200) : '') || 'Untitled Draft'

  if (b.chapterLabel !== undefined) {
    if (b.chapterLabel !== null && typeof b.chapterLabel !== 'string') return { data, error: 'Invalid chapter label.' }
    data.chapterLabel = typeof b.chapterLabel === 'string' ? clip(b.chapterLabel, 60) || null : null
  }

  if (b.topic !== undefined) {
    if (b.topic !== null && typeof b.topic !== 'string') return { data, error: 'Invalid topic.' }
    data.topic = typeof b.topic === 'string' ? clip(b.topic, 500) || null : null
  }

  if (b.deadline !== undefined) {
    if (b.deadline !== null && typeof b.deadline !== 'string') return { data, error: 'Invalid deadline.' }
    data.deadline = typeof b.deadline === 'string' ? clip(b.deadline, 40) || null : null
  }

  if (b.targetWords !== undefined) {
    if (b.targetWords === null || b.targetWords === '') data.targetWords = null
    else {
      const n = Number(b.targetWords)
      if (!Number.isInteger(n) || n < 1 || n > 1_000_000) return { data, error: 'The word target must be a whole number between 1 and 1,000,000.' }
      data.targetWords = n
    }
  }

  if (b.stage !== undefined) {
    if (!isWorkflowStage(b.stage)) return { data, error: 'Invalid stage.' }
    data.stage = b.stage
  }

  if (b.citationStyle !== undefined) {
    if (!isCitationStyle(b.citationStyle)) return { data, error: 'Invalid citation style.' }
    data.citationStyle = b.citationStyle
  }

  return { data }
}

/** Structural equality for JSON values. Postgres JSONB does not keep key order, so stringify alone is not enough. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]))
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  return ka.length === kb.length && ka.every((k) => jsonEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

export function asDoc(value: unknown): TipTapDoc {
  const v = value as TipTapDoc | null
  return v && v.type === 'doc' && Array.isArray(v.content) ? v : { type: 'doc', content: [] }
}

export const draftSummarySelect = {
  id: true,
  title: true,
  updatedAt: true,
  createdAt: true,
  topic: true,
  deadline: true,
  starred: true,
  projectId: true,
  order: true,
  chapterLabel: true,
  targetWords: true,
  stage: true,
  citationStyle: true,
  content: true,
} satisfies Prisma.DraftSelect

type SummaryRow = Prisma.DraftGetPayload<{ select: typeof draftSummarySelect }>

/** What the lists show for a draft or chapter: its fields and a citation-aware word count, never its body. */
export function toSummary(row: SummaryRow) {
  const { content, ...rest } = row
  return { ...rest, wordCount: countWords(asDoc(content)) }
}

/** The free plan allows FREE_DRAFT_LIMIT drafts in total; chapters of a project count as drafts. */
export async function freeLimitReached(user: { id: string; isPro: boolean }, adding = 1): Promise<boolean> {
  if (user.isPro) return false
  const count = await prisma.draft.count({ where: { userId: user.id } })
  return count + adding > FREE_DRAFT_LIMIT
}

export const draftLimitBody = {
  error: `The free plan includes up to ${FREE_DRAFT_LIMIT} drafts. Upgrade to Pro for unlimited drafts.`,
  code: 'DRAFT_LIMIT',
  limit: FREE_DRAFT_LIMIT,
}
