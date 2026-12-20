// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.
// SHARED SOURCE OF TRUTH: mirrored into frontend/src/lib/shared/ (see types.ts).
//
// Citation formatting on FlowDraft's Source. APA 7, IEEE and MLA 9 cover the common cases
// (journal articles, web pages, books, preprints); this is not a full CSL engine. The editor,
// Preview, DOCX, PDF, Markdown and LaTeX all call these functions, so they print the same text.

import type { CitationStyle, Source, TipTapDoc, TipTapNode } from './types.js'
import { CITATION_STYLE_INFO } from './types.js'

export interface Person {
  family: string
  given: string
}

const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv)$/i
const PARTICLE = /^(van|von|de|del|der|di|da|la|le|du|bin|al|el)$/i

/** "Jane Smith" and "Smith, Jane" both give { family: 'Smith', given: 'Jane' }. */
export function parseAuthor(raw: string): Person {
  const text = raw.replace(/\s+/g, ' ').trim()
  const comma = text.indexOf(',')
  if (comma > 0) return { family: text.slice(0, comma).trim(), given: text.slice(comma + 1).trim() }
  const parts = text.split(' ').filter(Boolean)
  while (parts.length > 1 && SUFFIX.test(parts[parts.length - 1])) parts.pop()
  if (parts.length <= 1) return { family: parts[0] ?? '', given: '' }
  let start = parts.length - 1
  while (start > 1 && PARTICLE.test(parts[start - 1])) start--
  return { family: parts.slice(start).join(' '), given: parts.slice(0, start).join(' ') }
}

const people = (source: Pick<Source, 'authors'>): Person[] => source.authors.map(parseAuthor).filter((a) => a.family)

function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((part) =>
      part
        .split('-')
        .filter(Boolean)
        .map((s) => `${s[0].toUpperCase()}.`)
        .join('-'),
    )
    .join(' ')
}

const endWithPeriod = (text: string): string => {
  const t = text.trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}

/** Where a reader can open the source: DOI first, then the stored URL. */
export function sourceLink(source: Pick<Source, 'doi' | 'url'>): string {
  return source.doi ? `https://doi.org/${source.doi}` : source.url
}

function shortTitle(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean)
  return words.length > 4 ? `${words.slice(0, 4).join(' ')}...` : words.join(' ') || 'Untitled'
}

/** True when a source has anything worth listing. */
export const hasContent = (source: Source): boolean => Boolean(source.title.trim() || source.authors.length)

/* ------------------------------------------------------------------ keys */

const KEY_PATTERN = /^[A-Za-z][\w:.-]{0,63}$/
export const isValidCiteKey = (key: unknown): key is string => typeof key === 'string' && KEY_PATTERN.test(key)

const STOP = new Set(['a', 'an', 'the', 'on', 'of', 'in', 'for', 'to', 'and', 'with', 'from', 'by', 'at', 'is', 'are'])

function ascii(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** smith2024, or smith2024a on a clash. A source with no author borrows the first word of its title. */
export function baseCiteKey(source: Pick<Source, 'authors' | 'title' | 'year'>): string {
  const family = ascii(people(source)[0]?.family ?? '')
  const word = family || ascii(source.title.split(/\s+/).find((w) => !STOP.has(w.toLowerCase()) && ascii(w)) ?? '') || 'source'
  const year = /\d{4}/.exec(source.year)?.[0] ?? 'nd'
  const key = `${word}${year}`
  return /^[a-z]/.test(key) ? key : `s${key}`
}

/**
 * Gives every source a unique, valid citeKey and keeps the ones it already has, so a citation
 * already placed in a chapter never changes. `changed` says whether anything was assigned.
 */
export function ensureCiteKeys(sources: Source[]): { sources: Source[]; changed: boolean } {
  const taken = new Set<string>()
  let changed = false
  const kept = sources.map((s) => {
    if (isValidCiteKey(s.citeKey) && !taken.has(s.citeKey)) {
      taken.add(s.citeKey)
      return s
    }
    return null
  })
  const out = sources.map((source, i) => {
    const existing = kept[i]
    if (existing) return existing
    changed = true
    const base = baseCiteKey(source)
    let key = base
    for (let n = 0; taken.has(key); n++) key = `${base}${String.fromCharCode(97 + (n % 26))}${n >= 26 ? Math.floor(n / 26) : ''}`
    taken.add(key)
    return { ...source, citeKey: key }
  })
  return { sources: out, changed }
}

export function sourcesByKey(sources: Source[]): Map<string, Source> {
  const map = new Map<string, Source>()
  for (const s of sources) if (s.citeKey && !map.has(s.citeKey)) map.set(s.citeKey, s)
  return map
}

/* --------------------------------------------------------------- in-text */

export interface CiteOptions {
  /** IEEE number, from first appearance. */
  number?: number
  /** "p. 7", "§3.2", "Eq. 4" */
  locator?: string
}

const cleanLocator = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

/** MLA cites a page number only: "p. 7" and "7" both give 7. */
const mlaLocator = (loc: string) => loc.replace(/^pp?\.\s*/i, '')

export function inTextCitation(source: Source, style: CitationStyle, opts: CiteOptions = {}): string {
  const loc = cleanLocator(opts.locator)
  if (style === 'ieee') return `[${opts.number ?? '?'}${loc ? `, ${loc}` : ''}]`
  const names = people(source).map((a) => a.family)

  if (style === 'mla') {
    const who =
      names.length === 0
        ? `"${shortTitle(source.title)}"`
        : names.length === 1
          ? names[0]
          : names.length === 2
            ? `${names[0]} and ${names[1]}`
            : `${names[0]} et al.`
    return `(${who}${loc ? ` ${mlaLocator(loc)}` : ''})`
  }

  const year = source.year || 'n.d.'
  const who = names.length === 0 ? shortTitle(source.title) : names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} et al.`
  return `(${who}, ${year}${loc ? `, ${loc}` : ''})`
}

/* ------------------------------------------------------------- reference */

function apaAuthors(list: Person[]): string {
  const names = list.map((a) => (a.given ? `${a.family}, ${initials(a.given)}` : a.family))
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]}, & ${names[1]}`
  if (names.length > 20) return `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`
  return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`
}

function apaReference(s: Source): string {
  const authors = apaAuthors(people(s))
  const year = s.year || 'n.d.'
  const title = endWithPeriod(s.title)
  const container = endWithPeriod(s.container)
  const head = authors ? `${endWithPeriod(authors)} (${year}). ${title}` : `${title} (${year}).`
  return [head, container, sourceLink(s)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

function ieeeAuthors(list: Person[]): string {
  const names = list.map((a) => (a.given ? `${initials(a.given)} ${a.family}` : a.family))
  if (names.length === 0) return ''
  if (names.length > 6) return `${names[0]} et al.`
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
}

function ieeeReference(s: Source, n: number): string {
  const authors = ieeeAuthors(people(s))
  const parts = [authors ? `${authors},` : '', s.title ? `"${s.title.replace(/[.,]$/, '')},"` : '', [s.container, s.year].filter(Boolean).join(', ')]
  const link = sourceLink(s)
  const body = parts.filter(Boolean).join(' ').trim()
  const tail = link ? ` [Online]. Available: ${link}` : ''
  return `[${n}] ${endWithPeriod(body)}${tail}`.replace(/\s+/g, ' ').trim()
}

function mlaAuthors(list: Person[]): string {
  if (list.length === 0) return ''
  const first = list[0].given ? `${list[0].family}, ${list[0].given}` : list[0].family
  if (list.length === 1) return endWithPeriod(first)
  if (list.length === 2) {
    const second = list[1].given ? `${list[1].given} ${list[1].family}` : list[1].family
    return endWithPeriod(`${first}, and ${second}`)
  }
  return `${first}, et al.`
}

function mlaReference(s: Source): string {
  const authors = mlaAuthors(people(s))
  const title = s.title ? `"${endWithPeriod(s.title)}"` : ''
  const tail = endWithPeriod([s.container, s.year, sourceLink(s)].filter(Boolean).join(', '))
  return [authors, title, tail].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

/** One reference-list entry. IEEE entries start with their number. */
export function referenceText(source: Source, style: CitationStyle, number = 1): string {
  return style === 'ieee' ? ieeeReference(source, number) : style === 'mla' ? mlaReference(source) : apaReference(source)
}

export const referenceListTitle = (style: CitationStyle): string => CITATION_STYLE_INFO[style].listTitle

const familyOf = (s: Source) => (people(s)[0]?.family ?? s.title).toLowerCase()

/** All sources, alphabetical as APA and MLA require (IEEE has no document to number from here). */
export function referenceEntries(sources: Source[], style: CitationStyle): string[] {
  const list = sources.filter(hasContent)
  if (style === 'ieee') return list.map((s, i) => referenceText(s, style, i + 1))
  return list
    .slice()
    .sort((a, b) => familyOf(a).localeCompare(familyOf(b)))
    .map((s) => referenceText(s, style))
}

/* ----------------------------------------------------------- the document */

function walk(nodes: TipTapNode[] | undefined, visit: (node: TipTapNode) => void): void {
  for (const n of nodes ?? []) {
    visit(n)
    walk(n.content, visit)
  }
}

/** Every citeKey the document cites, in the order it first appears. This fixes IEEE numbering and BibTeX filtering. */
export function collectCitedKeys(doc: TipTapDoc): string[] {
  const seen = new Set<string>()
  walk(doc.content, (n) => {
    if (n.type === 'citation') {
      const key = typeof n.attrs?.citeKey === 'string' ? n.attrs.citeKey : ''
      if (key) seen.add(key)
    }
  })
  return [...seen]
}

export const citationNumbers = (keys: string[]): Map<string, number> => new Map(keys.map((k, i) => [k, i + 1]))

export interface RenderedReference {
  citeKey: string
  number: number
  text: string
}

/**
 * The reference list for a set of cited keys. IEEE keeps first-appearance order and numbers; APA and
 * MLA sort by first author's family name. Keys with no source are returned in `missing`.
 */
export function referenceList(
  citedKeys: string[],
  byKey: Map<string, Source>,
  style: CitationStyle,
): { title: string; entries: RenderedReference[]; missing: string[] } {
  const missing: string[] = []
  const found: { key: string; source: Source; number: number }[] = []
  citedKeys.forEach((key, i) => {
    const source = byKey.get(key)
    if (source) found.push({ key, source, number: i + 1 })
    else missing.push(key)
  })
  const sorted =
    style === 'ieee'
      ? found
      : found.slice().sort((a, b) => familyOf(a.source).localeCompare(familyOf(b.source)) || a.source.year.localeCompare(b.source.year))
  return {
    title: referenceListTitle(style),
    entries: sorted.map((f) => ({ citeKey: f.key, number: f.number, text: referenceText(f.source, style, f.number) })),
    missing,
  }
}

/** How a `citation` node reads in the given style. A key with no source reads as a visible placeholder. */
export function citationText(
  node: TipTapNode,
  byKey: Map<string, Source>,
  style: CitationStyle,
  numbers: Map<string, number>,
): { text: string; missing: boolean } {
  const key = typeof node.attrs?.citeKey === 'string' ? node.attrs.citeKey : ''
  const locator = typeof node.attrs?.locator === 'string' ? node.attrs.locator : undefined
  const source = byKey.get(key)
  if (!source) return { text: `[${key || 'missing citation'}?]`, missing: true }
  return { text: inTextCitation(source, style, { number: numbers.get(key), locator }), missing: false }
}

export const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function referencesHtml(list: { title: string; entries: { text: string }[] }): string {
  if (!list.entries.length) return ''
  return `<h2>${escapeHtml(list.title)}</h2>${list.entries.map((e) => `<p class="reference">${escapeHtml(e.text)}</p>`).join('')}`
}

/* ---------------------------------------------------------------- BibTeX */

const TEX: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '&': '\\&',
  '%': '\\%',
  '#': '\\#',
  _: '\\_',
  $: '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}

export const texEscape = (s: string): string => s.replace(/[\\{}&%#_$~^]/g, (c) => TEX[c])

const PROCEEDINGS = /proceedings|conference|workshop|symposium|neurips|nips|icml|iclr|aaai|ijcai|acl|emnlp|naacl|cvpr|iccv|eccv|kdd|sigir/i

/** One BibTeX entry under the source's citeKey. */
export function bibEntry(s: Source): string {
  const kind = !s.container ? 'misc' : PROCEEDINGS.test(s.container) ? 'inproceedings' : 'article'
  const venueField = kind === 'article' ? 'journal' : kind === 'inproceedings' ? 'booktitle' : 'howpublished'
  const fields: [string, string | undefined][] = [
    ['title', s.title ? `{${texEscape(s.title)}}` : undefined],
    ['author', s.authors.length ? s.authors.map(texEscape).join(' and ') : undefined],
    ['year', s.year || undefined],
    [venueField, s.container ? texEscape(s.container) : undefined],
    ['doi', s.doi || undefined],
    ['url', s.url || undefined],
    ['note', s.notes ? texEscape(s.notes) : undefined],
  ]
  return `@${kind}{${s.citeKey ?? 'source'},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`
}

/** Entries sorted by key, so the file diffs cleanly between exports. */
export function toBibtex(sources: Source[]): string {
  const unique = new Map(sources.filter((s) => s.citeKey).map((s) => [s.citeKey as string, s]))
  const entries = [...unique.values()].sort((a, b) => (a.citeKey as string).localeCompare(b.citeKey as string)).map(bibEntry)
  return entries.length ? `${entries.join('\n\n')}\n` : ''
}

/** Every key a .bib file defines. */
export function bibKeys(bib: string): string[] {
  return [...bib.matchAll(/^@\w+\{([^,\s]+),/gm)].map((m) => m[1])
}

/** Every key cited with \cite and its variants. */
export function citedKeysInTex(tex: string): string[] {
  const keys = new Set<string>()
  const withoutComments = tex.replace(/(^|[^\\])%.*$/gm, '$1')
  for (const m of withoutComments.matchAll(/\\(?:cite|citet|citep|citealt|citealp|parencite|textcite|autocite)\*?(?:\[[^\]]*\]){0,2}\{([^}]*)\}/g)) {
    for (const key of m[1].split(',')) if (key.trim()) keys.add(key.trim())
  }
  return [...keys]
}

/** Checks that every \cite resolves in the .bib, and that the .bib holds nothing uncited. */
export function verifyCitations(texFiles: string[], bib: string): { cited: string[]; missing: string[]; unused: string[] } {
  const cited = [...new Set(texFiles.flatMap(citedKeysInTex))].sort()
  const defined = new Set(bibKeys(bib))
  return {
    cited,
    missing: cited.filter((k) => !defined.has(k)),
    unused: [...defined].filter((k) => !cited.includes(k)).sort(),
  }
}
