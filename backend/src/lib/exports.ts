// Server-side exports of FlowDraft text: LaTeX, Markdown and BibTeX, for one draft or a whole
// multi-chapter project. DOCX and PDF are built in the browser from the same shared formatter, so
// all of them print the same citations.
//
// Every \cite{key} in a chapter has exactly one entry in references.bib, and the .bib holds only
// what the chapters cite; the verification returned with each kit says so.

import {
  collectCitedKeys,
  referenceList,
  sourcesByKey,
  toBibtex,
  verifyCitations,
} from './shared/citations.js'
import { countWords, docToLatex, docToMarkdown, texText, type CitationMode } from './shared/convert.js'
import type { CitationStyle, Source, TipTapDoc } from './shared/types.js'
import type { ZipEntry } from './zip.js'

export interface ExportDraft {
  title: string
  chapterLabel?: string | null
  content: TipTapDoc
}

const BST: Record<CitationStyle, string> = { apa: 'apalike', ieee: 'IEEEtran', mla: 'plain' }

export const PREAMBLE = `% 00_preamble.tex: the packages the FlowDraft chapters use.
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{amsmath,amssymb,amsfonts,bm}
\\usepackage{booktabs,tabularx}
\\usepackage[hidelinks]{hyperref}
`

/** A file-name-safe slug. */
export const fileSlug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'chapter'

const yamlString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ')}"`
const today = () => new Date().toISOString().slice(0, 10)

/** One draft as a .tex file that compiles on its own: its bibliography is inside it. */
export function exportDraftLatex(draft: ExportDraft, sources: Source[], style: CitationStyle): { tex: string; cited: string[]; missing: string[] } {
  const byKey = sourcesByKey(sources)
  const { tex: body, cited } = docToLatex(draft.content)
  const list = referenceList(cited, byKey, style)
  // \bibitem labels are the citeKeys, so \cite{key} resolves without a .bib file.
  const bibitems = list.entries.map((e) => `\\bibitem{${e.citeKey}} ${texText(e.text.replace(/^\[\d+\]\s*/, ''))}`)
  const tex = [
    `% ${draft.title}: exported from FlowDraft on ${today()}.`,
    '\\documentclass[11pt]{article}',
    PREAMBLE.split('\n').filter((l) => l.startsWith('\\usepackage')).join('\n'),
    `\\title{${texText(draft.title)}}`,
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    body.trim(),
    ...(bibitems.length ? ['', `\\begin{thebibliography}{${Math.max(9, bibitems.length)}}`, ...bibitems, '\\end{thebibliography}'] : []),
    ...(list.missing.length ? ['', `% Citations with no source in this draft: ${list.missing.join(', ')}`] : []),
    '\\end{document}',
    '',
  ].join('\n')
  return { tex, cited, missing: list.missing }
}

/** The .bib for just the keys a draft cites. */
export function exportDraftBibtex(draft: ExportDraft, sources: Source[]): string {
  const byKey = sourcesByKey(sources)
  return toBibtex(collectCitedKeys(draft.content).map((k) => byKey.get(k)).filter((s): s is Source => Boolean(s)))
}

/**
 * One draft as Markdown. `text` renders citations in the chosen style and appends the reference
 * list, so the file reads on its own; `pandoc` writes [@key] and names references.bib; `wiki` writes [[key]].
 */
export function exportDraftMarkdown(draft: ExportDraft, sources: Source[], style: CitationStyle, mode: CitationMode = 'text'): string {
  const byKey = sourcesByKey(sources)
  const body = docToMarkdown(draft.content, { citationMode: mode, sourcesByKey: byKey, style })
  const front = ['---', `title: ${yamlString(draft.title)}`, ...(mode === 'pandoc' ? ['bibliography: references.bib'] : []), '---', '', ''].join('\n')
  if (mode !== 'text') return `${front}${body}`
  const list = referenceList(collectCitedKeys(draft.content), byKey, style)
  const refs = list.entries.length ? `\n## ${list.title}\n\n${list.entries.map((e) => `- ${e.text.replace(/([\\`*_[\]])/g, '\\$1')}`).join('\n')}\n` : ''
  return `${front}${body}${refs}`
}

export interface LatexKit {
  entries: ZipEntry[]
  verification: ReturnType<typeof verifyCitations>
  words: number
}

/** The whole project as a LaTeX kit: one file per chapter, one .bib, one main.tex. */
export function exportProjectLatexKit(project: { title: string; description?: string | null }, drafts: ExportDraft[], sources: Source[], style: CitationStyle): LatexKit {
  const byKey = sourcesByKey(sources)
  const used = new Set<string>()
  const chapters = drafts.map((d, i) => {
    const { tex, cited } = docToLatex(d.content, { chapters: true })
    cited.forEach((k) => used.add(k))
    const name = `${String(i + 1).padStart(2, '0')}_${fileSlug(d.title)}`
    return { name, content: `% ${d.chapterLabel ? `${d.chapterLabel}: ` : ''}${d.title}\n% Exported from FlowDraft.\n\n${tex}` }
  })
  const bib = toBibtex([...used].map((k) => byKey.get(k)).filter((s): s is Source => Boolean(s)))
  const verification = verifyCitations(chapters.map((c) => c.content), bib)
  const main = [
    `% main.tex: compiles the chapters of "${project.title}" on their own. In your own template, \\input the chapters instead.`,
    '\\documentclass[11pt]{report}',
    '\\input{00_preamble}',
    `\\title{${texText(project.title)}}`,
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    ...chapters.map((c) => `\\input{chapters/${c.name}}`),
    `\\bibliographystyle{${BST[style]}}`,
    '\\bibliography{references}',
    '\\end{document}',
    '',
  ].join('\n')
  const readme = [
    `LaTeX project for "${project.title}", exported from FlowDraft on ${today()}.`,
    '',
    '  00_preamble.tex   packages',
    '  chapters/         one file per chapter, in order',
    '  references.bib    one entry per cited source, under the same keys as every \\cite{}',
    '  main.tex          compiles the chapters on their own (pdflatex, bibtex, pdflatex twice)',
    '',
    `Citation check: ${verification.cited.length} cited keys, ${verification.missing.length} missing from references.bib, ${verification.unused.length} unused.`,
    ...(verification.missing.length ? [`Missing: ${verification.missing.join(', ')}`] : []),
    `Bibliography style: ${BST[style]} (matches ${style.toUpperCase()}; change it in main.tex to suit your template).`,
  ].join('\n')
  return {
    entries: [
      { path: 'main.tex', data: main },
      { path: '00_preamble.tex', data: PREAMBLE },
      ...chapters.map((c) => ({ path: `chapters/${c.name}.tex`, data: c.content })),
      { path: 'references.bib', data: bib },
      { path: 'README.txt', data: `${readme}\n` },
    ],
    verification,
    words: drafts.reduce((n, d) => n + countWords(d.content), 0),
  }
}

/** The whole project as Markdown files plus a .bib. */
export function exportProjectMarkdownKit(project: { title: string }, drafts: ExportDraft[], sources: Source[], style: CitationStyle, mode: CitationMode = 'pandoc'): ZipEntry[] {
  const byKey = sourcesByKey(sources)
  const used = new Set<string>()
  const files: ZipEntry[] = drafts.map((d, i) => {
    collectCitedKeys(d.content).forEach((k) => used.add(k))
    return { path: `${String(i + 1).padStart(2, '0')} - ${d.title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'Chapter'}.md`, data: exportDraftMarkdown(d, sources, style, mode) }
  })
  const bib = toBibtex([...used].map((k) => byKey.get(k)).filter((s): s is Source => Boolean(s)))
  return [...files, ...(bib ? [{ path: 'references.bib', data: bib }] : []), { path: 'README.txt', data: `Chapters of "${project.title}" exported from FlowDraft.\n` }]
}
