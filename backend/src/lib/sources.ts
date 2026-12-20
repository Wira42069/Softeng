// Citation sources stored on Draft.sources (standalone drafts) and Project.sources (multi-chapter
// projects) as JSON. The Source shape lives in lib/shared/types.ts, which is mirrored into the
// frontend, so both sides agree on it.

import { ensureCiteKeys, isValidCiteKey } from './shared/citations.js'
import type { Source } from './shared/types.js'

export type { Source } from './shared/types.js'

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

// Returns null when the payload is not a usable list. Every source leaves with a unique citeKey:
// ones it already had are kept (a citation in a chapter points at them), missing ones are assigned.
export function sanitizeSources(input: unknown): Source[] | null {
  if (!Array.isArray(input) || input.length > 200) return null

  const cleaned = input.map((raw, index): Source => {
    const item = (raw ?? {}) as Record<string, unknown>
    const authors = Array.isArray(item.authors)
      ? item.authors.map((author) => clip(author, 120)).filter(Boolean).slice(0, 30)
      : []
    const citeKey = typeof item.citeKey === 'string' && isValidCiteKey(item.citeKey.trim()) ? item.citeKey.trim() : undefined
    const notes = clip(item.notes, 2000)

    return {
      id: clip(item.id, 64) || `src-${index}`,
      ...(citeKey ? { citeKey } : {}),
      authors,
      title: clip(item.title, 500),
      year: clip(item.year, 10),
      container: clip(item.container, 300),
      url: clip(item.url, 500),
      doi: clip(item.doi, 200),
      ...(notes ? { notes } : {}),
    }
  })

  return ensureCiteKeys(cleaned).sources
}
