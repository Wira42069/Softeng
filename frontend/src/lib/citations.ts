// Citation sources and formatting for the browser. The formatter itself (APA 7, IEEE, MLA 9,
// locators, cite keys, BibTeX) is shared with the backend: see lib/shared/citations.ts. This file
// keeps the small helpers the screens use.

import {
  collectCitedKeys,
  ensureCiteKeys,
  escapeHtml,
  inTextCitation,
  referenceEntries,
  referenceList,
  referenceListTitle,
  referenceText,
  sourcesByKey,
} from './shared/citations'
import { CITATION_STYLE_INFO, CITATION_STYLES as STYLE_IDS, isCitationStyle } from './shared/types'
import type { CitationStyle, Source, TipTapDoc } from './shared/types'

export type { CitationStyle, Source }
export { ensureCiteKeys, escapeHtml, inTextCitation, referenceEntries, referenceListTitle, referenceText, sourcesByKey }

export const CITATION_STYLES: { value: CitationStyle; label: string }[] = STYLE_IDS.map((value) => ({
  value,
  label: CITATION_STYLE_INFO[value].label,
}))

export function emptySource(): Source {
  return {
    id: `src-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    authors: [],
    title: '',
    year: '',
    container: '',
    url: '',
    doi: '',
  }
}

export interface BuiltReferences {
  title: string
  entries: string[]
  /** Cited keys that have no source (a source was deleted after it was cited). */
  missing: string[]
}

// The reference list for a document. When the document has structured citations, the list holds
// the sources it cites. A draft written before citations were structured has none, so it lists
// every source, as it always did.
export function buildReferences(doc: TipTapDoc, sources: Source[], style: CitationStyle): BuiltReferences {
  const cited = collectCitedKeys(doc)
  if (cited.length === 0) return { title: referenceListTitle(style), entries: referenceEntries(sources, style), missing: [] }
  const list = referenceList(cited, sourcesByKey(sources), style)
  return { title: list.title, entries: list.entries.map((e) => e.text), missing: list.missing }
}

// HTML appended to the preview and the PDF export. All text is escaped.
export function referencesHtmlFor(doc: TipTapDoc, sources: Source[], style: CitationStyle): string {
  const refs = buildReferences(doc, sources, style)
  if (refs.entries.length === 0) return ''
  return `<h2>${escapeHtml(refs.title)}</h2>${refs.entries.map((entry) => `<p>${escapeHtml(entry)}</p>`).join('')}`
}

/* ---------------------------- */
/* PER-BROWSER STYLE PREFERENCE */
/* ---------------------------- */

const STYLE_KEY = 'flowdraft-citation-style'

export function loadCitationStyle(): CitationStyle {
  try {
    const stored = localStorage.getItem(STYLE_KEY)
    return isCitationStyle(stored) ? stored : 'apa'
  } catch {
    return 'apa'
  }
}

export function saveCitationStyle(style: CitationStyle): void {
  try {
    localStorage.setItem(STYLE_KEY, style)
  } catch {
    // storage unavailable; the choice just won't persist
  }
}
