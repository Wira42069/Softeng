// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.
// SHARED SOURCE OF TRUTH: mirrored into frontend/src/lib/shared/ (see types.ts).
//
// Structure (editing) mode's document operations: the outline, the paragraph workspaces, sentence
// splitting and reordering. A paragraph travels through the sentence editor as Markdown text with
// [@citeKey] tokens, so reordering or rewording sentences never drops a citation or a bold run.

import { inlineToMarkdown, nodeText, parseInline, wordCount } from './convert.js'
import type { OutlineItem, ParagraphWorkspaceItem, SentenceItem, TipTapDoc, TipTapNode } from './types.js'

/* ------------------------------------------------------------- sentences */

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'rev', 'hon', 'pres', 'gov', 'sen', 'rep', 'gen', 'col', 'lt', 'capt', 'sgt', 'cpl', 'pvt', 'st', 'ave', 'blvd',
  'rd', 'ln', 'ct', 'pl', 'ter', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec', 'vs', 'etc', 'al', 'inc', 'corp',
  'ltd', 'co', 'e.g', 'i.e', 'v', 'viz', 'cf', 'pp', 'op', 'cit', 'trans', 'vol', 'no', 'fig', 'figs', 'p', 'ch', 'sec', 'eq', 'eqs', 'tab', 'approx',
])

function simpleHash(s: string): string {
  let hash = 0
  for (let i = 0; i < s.length; i++) {
    hash = (hash << 5) - hash + s.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash).toString(36)
}

/** Splits at . ! ? followed by a space, skipping abbreviations and anything inside [@…], $…$ or `…`. */
export function splitToSentences(text: string, paragraphId: string, paragraphIndex: number): SentenceItem[] {
  if (!text.trim()) return []
  // Mask spans that hold punctuation but are not sentence ends, then restore them in each piece.
  const masks: string[] = []
  const masked = text.replace(/\[@[^\]]*\]|\$\$[^$]+\$\$|\$[^$\n]+\$|`[^`\n]+`/g, (m) => {
    masks.push(m)
    return `\u0001${masks.length - 1}\u0002`
  })
  // eslint-disable-next-line no-control-regex -- \u0001/\u0002 delimit masked spans on purpose
  const restore = (s: string) => s.replace(/\u0001(\d+)\u0002/g, (_, i: string) => masks[Number(i)] ?? '')

  const pieces: string[] = []
  let start = 0
  const n = masked.length
  for (let i = 0; i < n; i++) {
    const ch = masked[i]
    if (ch !== '.' && ch !== '!' && ch !== '?') continue
    let end = i
    // Closing quotes, brackets and citation masks belong to the sentence they end.
    while (end + 1 < n && /["')\]”’]/.test(masked[end + 1])) end++
    while (end + 1 < n && masked[end + 1] === '\u0001') {
      const close = masked.indexOf('\u0002', end + 1)
      if (close < 0) break
      end = close
    }
    const next = masked[end + 1]
    const spaced = next === ' ' || next === '\n' || next === '\t'
    if (!spaced || masked.slice(end + 2).trim() === '') {
      i = end
      continue
    }
    let ws = i - 1
    while (ws >= 0 && /[a-zA-Z.]/.test(masked[ws])) ws--
    const spelled = masked.slice(ws + 1, i)
    const word = spelled.toLowerCase()
    // A single capital letter before the dot is an initial ("J. Doe"), not the end of a sentence.
    const initial = /^[A-Z]$/.test(spelled)
    if (ch === '.' && (ABBREVIATIONS.has(word) || initial)) {
      i = end
      continue
    }
    pieces.push(masked.slice(start, end + 1).trim())
    start = end + 1
    i = end
  }
  if (start < n) pieces.push(masked.slice(start).trim())
  return pieces
    .map(restore)
    .filter(Boolean)
    .map((s, idx) => ({ id: `${paragraphId}-${idx}-${simpleHash(s.slice(0, 20))}`, text: s, paragraphIndex, sentenceIndex: idx, variations: [] }))
}

/* --------------------------------------------------------- paragraph text */

/** A paragraph as the sentence editor shows it: Markdown with [@citeKey] tokens. */
export function paragraphText(node: TipTapNode): string {
  return inlineToMarkdown(node.content, { citationMode: 'pandoc' }).replace(/ {2}\n/g, ' ').trim()
}

/** The inverse: text typed in the sentence editor back into inline nodes. */
export function textToInline(text: string): TipTapNode[] {
  const t = text.trim()
  return t ? parseInline(t, { trustPandoc: true }) : []
}

/* --------------------------------------------------------------- outline */

export const headingId = (blockIndex: number) => `heading-${blockIndex}`

const levelOf = (node: TipTapNode) => Number(node.attrs?.level ?? 1) || 1

export function extractOutline(doc: TipTapDoc): OutlineItem[] {
  return doc.content.flatMap((node, i): OutlineItem[] =>
    node.type === 'heading' ? [{ id: headingId(i), title: nodeText(node), level: levelOf(node), blockIndex: i }] : [],
  )
}

export function addOutlineHeading(doc: TipTapDoc, level: number, afterBlockIndex?: number): TipTapDoc {
  const heading: TipTapNode = { type: 'heading', attrs: { level }, content: [{ type: 'text', text: 'New heading' }] }
  const at = afterBlockIndex !== undefined && afterBlockIndex >= 0 ? afterBlockIndex + 1 : doc.content.length
  const content = [...doc.content]
  content.splice(at, 0, heading, { type: 'paragraph' })
  return { type: 'doc', content }
}

export function renameOutlineHeading(doc: TipTapDoc, blockIndex: number, title: string): TipTapDoc {
  const node = doc.content[blockIndex]
  if (!node || node.type !== 'heading') return doc
  const content = [...doc.content]
  content[blockIndex] = { ...node, content: title ? [{ type: 'text', text: title }] : [] }
  return { type: 'doc', content }
}

/** Moves a section, with its sub-sections, to the place of another heading: before it going up, after it going down. */
export function moveOutlineBlock(doc: TipTapDoc, fromBlockIndex: number, toBlockIndex: number): TipTapDoc {
  const lead: TipTapNode[] = []
  const sections: { index: number; level: number; nodes: TipTapNode[] }[] = []
  doc.content.forEach((node, i) => {
    if (node.type === 'heading') sections.push({ index: i, level: levelOf(node), nodes: [node] })
    else if (sections.length) sections[sections.length - 1].nodes.push(node)
    else lead.push(node)
  })
  const from = sections.findIndex((s) => s.index === fromBlockIndex)
  const to = sections.findIndex((s) => s.index === toBlockIndex)
  if (from < 0 || to < 0 || from === to) return doc
  // The heading drags everything beneath it that sits deeper in the outline.
  let size = 1
  while (from + size < sections.length && sections[from + size].level > sections[from].level) size++
  if (to > from && to < from + size) return doc
  const moved = sections.splice(from, size)
  let at = to < from ? to : to - size
  if (to > from) {
    const target = sections[at]
    at++
    while (at < sections.length && sections[at].level > target.level) at++
  }
  sections.splice(at, 0, ...moved)
  return { type: 'doc', content: [...lead, ...sections.flatMap((s) => s.nodes)] }
}

/** Deletes a section with its sub-sections, or a single block that is not a heading. */
export function deleteOutlineBlock(doc: TipTapDoc, blockIndex: number): TipTapDoc {
  const node = doc.content[blockIndex]
  if (!node) return doc
  const content = [...doc.content]
  let end = blockIndex + 1
  if (node.type === 'heading') {
    const level = levelOf(node)
    while (end < content.length && !(content[end].type === 'heading' && levelOf(content[end]) <= level)) end++
  }
  content.splice(blockIndex, end - blockIndex)
  return { type: 'doc', content }
}

/* ------------------------------------------------------------- workspaces */

export function lengthStatus(words: number): ParagraphWorkspaceItem['lengthStatus'] {
  return words < 10 ? 'too-short' : words > 50 ? 'too-long' : 'optimal'
}

const wordsOf = (s: string) => wordCount(s.replace(/\[@[^\]]*\]/g, ''))

/** The id of the section for text that comes before any heading. */
export const LEAD_ID = 'lead'

/**
 * One workspace per heading: the text under it, split into sentences. Sentences carry their block
 * index. Text before the first heading (or all of a chapter that has no headings, as prose often
 * does) is a workspace of its own, with level 0.
 */
export function getParagraphWorkspaces(doc: TipTapDoc): ParagraphWorkspaceItem[] {
  const result: ParagraphWorkspaceItem[] = []
  const build = (id: string, from: number, title: string, level: number): ParagraphWorkspaceItem => {
    const sentences: SentenceItem[] = []
    const texts: string[] = []
    for (let j = from; j < doc.content.length && doc.content[j].type !== 'heading'; j++) {
      const current = doc.content[j]
      if (current.type !== 'paragraph') continue
      const text = paragraphText(current)
      texts.push(text)
      splitToSentences(text, `${id}-p${j}`, j).forEach((s, idx) => sentences.push({ ...s, paragraphIndex: j, sentenceIndex: idx }))
    }
    const combined = texts.join('\n\n')
    const words = wordsOf(combined)
    return { id: `paragraph-${id}`, headingId: id, title, level, text: combined, sentences, wordCount: words, lengthStatus: lengthStatus(words) }
  }
  const lead = build(LEAD_ID, 0, '', 0)
  if (lead.sentences.length) result.push(lead)
  doc.content.forEach((node, i) => {
    if (node.type === 'heading') result.push(build(headingId(i), i + 1, nodeText(node), levelOf(node)))
  })
  return result
}

/** Writes edited sentences back: each paragraph is rebuilt from its sentences, citations and marks intact. */
export function updateParagraphSentences(doc: TipTapDoc, newSentences: SentenceItem[]): TipTapDoc {
  const nodes = [...doc.content]
  const grouped = new Map<number, SentenceItem[]>()
  for (const s of newSentences) grouped.set(s.paragraphIndex, [...(grouped.get(s.paragraphIndex) ?? []), s])
  for (const [index, sentences] of grouped) {
    const node = nodes[index]
    if (!node || node.type !== 'paragraph') continue
    const text = sentences.map((s) => s.text.trim()).filter(Boolean).join(' ')
    // An untouched paragraph is left exactly as it is, so its font, colour and alignment survive.
    if (text === paragraphText(node)) continue
    const content = textToInline(text)
    nodes[index] = content.length ? { ...node, content } : { type: 'paragraph' }
  }
  return { type: 'doc', content: nodes }
}

/**
 * Writes a section's sentences back after they were reordered, edited or deleted. The section keeps
 * its paragraph slots: sentence 1 goes where the first sentence was, and so on, so moving a sentence
 * across a paragraph break works. A paragraph left with no sentence is emptied rather than left stale.
 */
export function applySectionSentences(doc: TipTapDoc, space: Pick<ParagraphWorkspaceItem, 'sentences'>, ordered: SentenceItem[]): TipTapDoc {
  const slots = space.sentences.map((s) => s.paragraphIndex)
  const paragraphs = [...new Set(slots)]
  const last = paragraphs[paragraphs.length - 1]
  if (last === undefined) return doc
  const placed = ordered.map((s, i) => ({ ...s, paragraphIndex: slots[i] ?? last }))
  const emptied = paragraphs
    .filter((p) => !placed.some((s) => s.paragraphIndex === p))
    .map((p) => ({ id: `empty-${p}`, text: '', paragraphIndex: p, sentenceIndex: 0 }))
  return updateParagraphSentences(doc, [...placed, ...emptied])
}

/**
 * Puts text into a section that has no sentence yet: into the paragraph under its heading, which is
 * made when the heading has none. Returns the document as it was if the section cannot be found.
 */
export function fillEmptySection(doc: TipTapDoc, sectionHeadingId: string, text: string): TipTapDoc {
  const content = textToInline(text)
  if (!content.length) return doc
  const nodes = [...doc.content]
  let at: number
  if (sectionHeadingId === LEAD_ID) at = 0
  else {
    const h = Number(sectionHeadingId.replace(/^heading-/, ''))
    if (!Number.isInteger(h) || nodes[h]?.type !== 'heading') return doc
    at = h + 1
  }
  const next = nodes[at]
  if (next && next.type === 'paragraph') nodes[at] = { ...next, content }
  else nodes.splice(at, 0, { type: 'paragraph', content })
  return { type: 'doc', content: nodes }
}

export function paragraphLength(words: number): { label: string; hint: string } {
  const s = lengthStatus(words)
  if (s === 'too-short') return { label: 'Short', hint: 'Under 10 words. Is the idea finished?' }
  if (s === 'too-long') return { label: 'Long', hint: 'Over 50 words. Consider splitting it.' }
  return { label: 'Good length', hint: '10 to 50 words.' }
}
