// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.
// SHARED SOURCE OF TRUTH: mirrored into frontend/src/lib/shared/ (see types.ts).
//
// Deterministic converters between a TipTap document and the formats FlowDraft exports:
// Markdown (plain, Pandoc, wiki), LaTeX, HTML and plain text, plus word counts. Pure functions,
// used by the server's exports and by the browser's editor, preview, DOCX and PDF.

import { citationNumbers, citationText, collectCitedKeys } from './citations.js'
import type { CitationStyle, Source, TipTapDoc, TipTapMark, TipTapNode } from './types.js'

/* ------------------------------------------------------------------ text */

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'listItem', 'bulletList', 'orderedList', 'codeBlock'])

function collect(nodes: TipTapNode[] | undefined): string {
  return (nodes ?? [])
    .map((n) => {
      if (n.type === 'text') return n.text ?? ''
      if (n.type === 'citation') return ''
      if (n.type === 'hardBreak') return ' '
      const inner = collect(n.content)
      return BLOCKS.has(n.type) ? ` ${inner} ` : inner
    })
    .join('')
}

/** The words a reader sees, without citation chips. Block boundaries count as spaces. */
export function docToPlainText(doc: TipTapDoc): string {
  return collect(doc.content).replace(/\s+/g, ' ').trim()
}

/** A word has a letter or digit in it: the full stop left after a citation chip, or a lone dash, is not one. */
export const wordCount = (text: string): number => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length

export function countWords(doc: TipTapDoc): number {
  return wordCount(docToPlainText(doc))
}

export function nodeText(node: TipTapNode): string {
  return collect(node.content).replace(/\s+/g, ' ').trim()
}

/* -------------------------------------------------------------- Markdown out */

export type CitationMode = 'wiki' | 'pandoc' | 'text'

export interface MarkdownOptions {
  citationMode: CitationMode
  sourcesByKey?: Map<string, Source>
  style?: CitationStyle
}

/** Escapes characters Markdown would read as formatting. Paired $math$ is left exactly as written. */
function escapeMd(s: string): string {
  return s
    .split(/(\$\$[^$]+\$\$|\$[^$\n]+\$)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/([\\`*_[\]])/g, '\\$1')))
    .join('')
}

const hasMark = (n: TipTapNode, type: string) => n.marks?.some((m) => m.type === type) ?? false

function citationMarkdown(node: TipTapNode, opts: MarkdownOptions, numbers: Map<string, number>): string {
  const key = typeof node.attrs?.citeKey === 'string' ? node.attrs.citeKey : ''
  const locator = typeof node.attrs?.locator === 'string' ? node.attrs.locator.trim() : ''
  if (!key) return ''
  if (opts.citationMode === 'wiki') return locator ? `[[${key}|${locator.replace(/[\]|]/g, ' ')}]]` : `[[${key}]]`
  if (opts.citationMode === 'pandoc') return locator ? `[@${key}, ${locator.replace(/[\]]/g, ' ')}]` : `[@${key}]`
  return citationText(node, opts.sourcesByKey ?? new Map(), opts.style ?? 'apa', numbers).text
}

export function inlineToMarkdown(nodes: TipTapNode[] | undefined, opts: MarkdownOptions, numbers: Map<string, number> = new Map()): string {
  let out = ''
  for (const n of nodes ?? []) {
    if (n.type === 'text') {
      const text = n.text ?? ''
      if (!text) continue
      if (hasMark(n, 'code')) {
        out += `\`${text}\``
        continue
      }
      // Keep leading and trailing spaces outside the markers, as Markdown requires.
      const lead = /^\s*/.exec(text)![0]
      const trail = /\s*$/.exec(text.slice(lead.length))![0]
      let core = escapeMd(text.slice(lead.length, text.length - trail.length))
      if (!core) {
        out += text
        continue
      }
      if (hasMark(n, 'bold')) core = `**${core}**`
      if (hasMark(n, 'italic')) core = `*${core}*`
      out += `${lead}${core}${trail}`
    } else if (n.type === 'citation') out += citationMarkdown(n, opts, numbers)
    else if (n.type === 'hardBreak') out += '  \n'
    else out += inlineToMarkdown(n.content, opts, numbers)
  }
  return out
}

function listMarkdown(node: TipTapNode, opts: MarkdownOptions, numbers: Map<string, number>, indent: string): string[] {
  const ordered = node.type === 'orderedList'
  const lines: string[] = []
  ;(node.content ?? []).forEach((item, idx) => {
    const marker = ordered ? `${idx + 1}. ` : '- '
    const pad = indent + ' '.repeat(marker.length)
    let first = true
    for (const child of item.content ?? []) {
      if (child.type === 'bulletList' || child.type === 'orderedList') lines.push(...listMarkdown(child, opts, numbers, pad))
      else {
        const text = inlineToMarkdown(child.content, opts, numbers).replace(/\n\s*/g, ' ').trim()
        lines.push(first ? `${indent}${marker}${text}` : `${pad}${text}`)
        first = false
      }
    }
    if (first) lines.push(`${indent}${marker}`.trimEnd())
  })
  return lines
}

function blocksMarkdown(nodes: TipTapNode[] | undefined, opts: MarkdownOptions, numbers: Map<string, number>): string[] {
  const out: string[] = []
  for (const n of nodes ?? []) {
    if (n.type === 'heading') {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1) || 1))
      const text = inlineToMarkdown(n.content, opts, numbers).replace(/\s+/g, ' ').trim()
      if (text) out.push(`${'#'.repeat(level)} ${text}`)
    } else if (n.type === 'paragraph') {
      let text = inlineToMarkdown(n.content, opts, numbers).trim()
      if (!text) continue
      // A paragraph that would read as another block gets its first character escaped.
      if (/^(#{1,6}\s|>|[-+*]\s|\d+[.)]\s|```|---)/.test(text)) text = `\\${text}`
      out.push(text)
    } else if (n.type === 'bulletList' || n.type === 'orderedList') out.push(listMarkdown(n, opts, numbers, '').join('\n'))
    else if (n.type === 'blockquote') {
      const inner = blocksMarkdown(n.content, opts, numbers).join('\n\n')
      if (inner) out.push(inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'))
    } else if (n.type === 'codeBlock') {
      const lang = typeof n.attrs?.language === 'string' ? n.attrs.language : ''
      out.push(`\`\`\`${lang}\n${collect(n.content).replace(/\n$/, '')}\n\`\`\``)
    } else if (n.type === 'horizontalRule') out.push('---')
    else if (n.content) out.push(...blocksMarkdown(n.content, opts, numbers))
  }
  return out
}

/** Clean Markdown: [[citeKey]] (wiki), [@citeKey] (Pandoc), or the rendered citation text. */
export function docToMarkdown(doc: TipTapDoc, opts: MarkdownOptions): string {
  const numbers = citationNumbers(collectCitedKeys(doc))
  const text = blocksMarkdown(doc.content, opts, numbers).join('\n\n')
  return text ? `${text}\n` : ''
}

/** Plain text with citations written out in the chosen style. Blocks are separated by a blank line. */
export function docToText(doc: TipTapDoc, byKey: Map<string, Source>, style: CitationStyle): string {
  const numbers = citationNumbers(collectCitedKeys(doc))
  const inline = (nodes: TipTapNode[] | undefined): string =>
    (nodes ?? [])
      .map((n) => {
        if (n.type === 'text') return n.text ?? ''
        if (n.type === 'citation') return citationText(n, byKey, style, numbers).text
        if (n.type === 'hardBreak') return '\n'
        return inline(n.content)
      })
      .join('')
  const blocks = (nodes: TipTapNode[] | undefined, prefix = ''): string[] => {
    const out: string[] = []
    for (const n of nodes ?? []) {
      if (n.type === 'heading' || n.type === 'paragraph' || n.type === 'codeBlock') {
        const t = inline(n.content).trim()
        if (t) out.push(prefix + t)
      } else if (n.type === 'bulletList' || n.type === 'orderedList') {
        ;(n.content ?? []).forEach((item, i) => {
          const t = blocks(item.content).join(' ')
          if (t) out.push(`${prefix}${n.type === 'bulletList' ? '-' : `${i + 1}.`} ${t}`)
        })
      } else if (n.content) out.push(...blocks(n.content, prefix))
    }
    return out
  }
  return blocks(doc.content).join('\n\n')
}

/* --------------------------------------------------------------- Markdown in */

export interface ParseContext {
  /** Whether [@key] names a source. */
  isKnownKey?: (key: string) => boolean
  /** [@key] always becomes a citation when true (the editor's own round trip). Default false. */
  trustPandoc?: boolean
}

const INLINE_RE =
  /\\([\\`*_[\]$#>~|{}()!+.-])|(`[^`\n]+`)|(\$\$[^$]+\$\$|\$[^$\n]+\$)|\[@([^\]\n]+)\]|\*\*(.+?)\*\*|(?<![A-Za-z0-9*])\*([^*\s](?:[^*]*[^*\s])?)\*(?!\*)|(?<![A-Za-z0-9_])_([^_\s](?:[^_]*[^_\s])?)_(?![A-Za-z0-9_])/g

const PANDOC_KEY = /^[A-Za-z][\w:.-]*/

function textNode(text: string, marks: TipTapMark[]): TipTapNode {
  return marks.length ? { type: 'text', text, marks: marks.map((m) => ({ ...m })) } : { type: 'text', text }
}

function mergeText(nodes: TipTapNode[]): TipTapNode[] {
  const out: TipTapNode[] = []
  for (const n of nodes) {
    const prev = out[out.length - 1]
    if (prev && prev.type === 'text' && n.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(n.marks ?? [])) prev.text = `${prev.text}${n.text}`
    else out.push(n)
  }
  return out
}

const citationNode = (citeKey: string, locator?: string): TipTapNode => ({ type: 'citation', attrs: locator ? { citeKey, locator } : { citeKey } })

/** Inline Markdown to TipTap nodes: bold, italic, code, math (kept as text) and [@key] citations. */
export function parseInline(text: string, ctx: ParseContext = {}, marks: TipTapMark[] = []): TipTapNode[] {
  const out: TipTapNode[] = []
  let last = 0
  // A fresh regex per call: parseInline recurses into bold and italic runs.
  const re = new RegExp(INLINE_RE.source, 'g')
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(textNode(text.slice(last, m.index), marks))
    last = m.index + m[0].length
    if (m[1] !== undefined) out.push(textNode(m[1], marks))
    else if (m[2] !== undefined) out.push(textNode(m[2].slice(1, -1), [...marks.filter((x) => x.type !== 'code'), { type: 'code' }]))
    else if (m[3] !== undefined) out.push(textNode(m[3], marks))
    else if (m[4] !== undefined) {
      const parts = m[4].split(';').map((s) => s.trim().replace(/^@/, '')).filter(Boolean)
      let any = false
      for (const part of parts) {
        const k = PANDOC_KEY.exec(part)?.[0]
        const rest = k ? part.slice(k.length).replace(/^\s*,?\s*/, '').trim() : ''
        if (k && (ctx.trustPandoc || ctx.isKnownKey?.(k))) {
          out.push(citationNode(k, rest || undefined))
          any = true
        }
      }
      if (!any) out.push(textNode(`[@${m[4]}]`, marks))
    } else if (m[5] !== undefined) out.push(...parseInline(m[5], ctx, [...marks.filter((x) => x.type !== 'bold'), { type: 'bold' }]))
    else if (m[6] !== undefined || m[7] !== undefined) out.push(...parseInline((m[6] ?? m[7])!, ctx, [...marks.filter((x) => x.type !== 'italic'), { type: 'italic' }]))
  }
  if (last < text.length) out.push(textNode(text.slice(last), marks))
  return mergeText(out)
}

/**
 * A short piece of Markdown (an AI reply, for instance) as blocks: paragraphs, "-" and "1." lists,
 * and "#" headings, with [@key] tokens turned into citation nodes for the keys in `known`.
 */
export function markdownToBlocks(markdown: string, known: (key: string) => boolean): TipTapNode[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const out: TipTapNode[] = []
  let para: string[] = []
  let list = null as { ordered: boolean; items: TipTapNode[] } | null
  const flushPara = () => {
    if (!para.length) return
    const content = parseInline(para.join(' ').trim(), { isKnownKey: known })
    if (content.length) out.push({ type: 'paragraph', content })
    para = []
  }
  const flushList = () => {
    if (list) out.push({ type: list.ordered ? 'orderedList' : 'bulletList', content: list.items })
    list = null
  }
  for (const raw of lines) {
    const line = raw.replace(/\t/g, '    ')
    if (!line.trim()) {
      flushPara()
      flushList()
      continue
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      flushPara()
      flushList()
      out.push({ type: 'heading', attrs: { level: heading[1].length }, content: parseInline(heading[2], { isKnownKey: known }) })
      continue
    }
    const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line)
    if (item) {
      flushPara()
      const ordered = /\d/.test(item[2])
      if (list && list.ordered !== ordered) flushList()
      list ??= { ordered, items: [] }
      // Nested bullets stay in the same list, flattened: the editor's lists are one level deep here.
      list.items.push({ type: 'listItem', content: [{ type: 'paragraph', content: parseInline(item[3].trim(), { isKnownKey: known }) }] })
      continue
    }
    flushList()
    para.push(line.trim())
  }
  flushPara()
  flushList()
  return out
}

/* ------------------------------------------------------------------ LaTeX */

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

/** Unicode a plain pdfLaTeX run would choke on, as math. */
const UNICODE_MATH: Record<string, string> = {
  '→': '\\rightarrow', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '≤': '\\leq', '≥': '\\geq', '≈': '\\approx', '≠': '\\neq',
  '×': '\\times', '±': '\\pm', '∞': '\\infty', '∑': '\\sum', '∏': '\\prod', '∈': '\\in', '∉': '\\notin', '⊂': '\\subset', '⊆': '\\subseteq',
  '∀': '\\forall', '∃': '\\exists', '∇': '\\nabla', '∂': '\\partial', '√': '\\surd', '·': '\\cdot', '‖': '\\|',
  α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\epsilon', ζ: '\\zeta', η: '\\eta', θ: '\\theta', ι: '\\iota', κ: '\\kappa', λ: '\\lambda',
  μ: '\\mu', ν: '\\nu', ξ: '\\xi', π: '\\pi', ρ: '\\rho', σ: '\\sigma', τ: '\\tau', υ: '\\upsilon', φ: '\\phi', χ: '\\chi', ψ: '\\psi', ω: '\\omega',
  Γ: '\\Gamma', Δ: '\\Delta', Θ: '\\Theta', Λ: '\\Lambda', Ξ: '\\Xi', Π: '\\Pi', Σ: '\\Sigma', Φ: '\\Phi', Ψ: '\\Psi', Ω: '\\Omega',
}
const UNICODE_RE = new RegExp(`[${Object.keys(UNICODE_MATH).join('')}]`, 'g')

/** Text to LaTeX. Paired $…$ and $$…$$ stay math; everything else is escaped. */
export function texText(s: string): string {
  return s
    .split(/(\$\$[^$]+\$\$|\$[^$\n]+\$)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part
      return part
        .replace(/[\\{}&%#_$~^]/g, (c) => TEX[c])
        .replace(/§/g, '\\S{}')
        .replace(/“/g, '``')
        .replace(/”/g, "''")
        .replace(/‘/g, '`')
        .replace(/’/g, "'")
        .replace(/–/g, '--')
        .replace(/—/g, '---')
        .replace(/…/g, '\\ldots{}')
        .replace(UNICODE_RE, (c) => `\\ensuremath{${UNICODE_MATH[c]}}`)
    })
    .join('')
}

function inlineLatex(nodes: TipTapNode[] | undefined, used: Set<string>): string {
  let out = ''
  for (const n of nodes ?? []) {
    if (n.type === 'text') {
      let t = hasMark(n, 'code') ? `\\texttt{${texText(n.text ?? '')}}` : texText(n.text ?? '')
      if (hasMark(n, 'bold')) t = `\\textbf{${t}}`
      if (hasMark(n, 'italic')) t = `\\emph{${t}}`
      out += t
    } else if (n.type === 'citation') {
      const key = typeof n.attrs?.citeKey === 'string' ? n.attrs.citeKey : ''
      if (!key) continue
      used.add(key)
      // A bracket inside \cite[...] would end the optional argument early.
      const loc = typeof n.attrs?.locator === 'string' ? n.attrs.locator.replace(/[[\]]/g, '').trim() : ''
      out += loc ? `~\\cite[${texText(loc)}]{${key}}` : `~\\cite{${key}}`
    } else if (n.type === 'hardBreak') out += '\\\\\n'
    else out += inlineLatex(n.content, used)
  }
  // A citation glued to nothing (start of a paragraph) should not begin with a tie.
  return out.replace(/^~\\cite/, '\\cite').replace(/ ~\\cite/g, '~\\cite')
}

const SECTION_ARTICLE = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph', 'subparagraph']
const SECTION_REPORT = ['chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']

function blocksLatex(nodes: TipTapNode[] | undefined, used: Set<string>, sections: string[]): string[] {
  const out: string[] = []
  for (const n of nodes ?? []) {
    if (n.type === 'heading') {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1) || 1))
      const text = inlineLatex(n.content, used).replace(/\s+/g, ' ').trim()
      if (text) out.push(`\\${sections[level - 1]}{${text}}`)
    } else if (n.type === 'paragraph') {
      const text = inlineLatex(n.content, used).trim()
      if (text) out.push(text)
    } else if (n.type === 'bulletList' || n.type === 'orderedList') {
      const env = n.type === 'bulletList' ? 'itemize' : 'enumerate'
      const items = (n.content ?? []).map((item) => {
        const parts = (item.content ?? []).map((c) =>
          c.type === 'bulletList' || c.type === 'orderedList' ? blocksLatex([c], used, sections).join('\n') : inlineLatex(c.content, used).trim(),
        )
        return `  \\item ${parts.join('\n')}`.replace(/\n/g, '\n  ')
      })
      out.push([`\\begin{${env}}`, ...items, `\\end{${env}}`].join('\n'))
    } else if (n.type === 'blockquote') out.push(['\\begin{quote}', ...blocksLatex(n.content, used, sections), '\\end{quote}'].join('\n'))
    else if (n.type === 'codeBlock') out.push(['\\begin{verbatim}', collect(n.content).replace(/\n$/, ''), '\\end{verbatim}'].join('\n'))
    else if (n.content) out.push(...blocksLatex(n.content, used, sections))
  }
  return out
}

/**
 * The chapter body as LaTeX. Citations become \cite{key} or \cite[locator]{key}; the keys used are returned.
 * With `chapters`, a level-1 heading is a \chapter (for the report class); otherwise it is a \section.
 */
export function docToLatex(doc: TipTapDoc, opts: { chapters?: boolean } = {}): { tex: string; cited: string[] } {
  const used = new Set<string>()
  const tex = blocksLatex(doc.content, used, opts.chapters ? SECTION_REPORT : SECTION_ARTICLE).join('\n\n')
  return { tex: tex ? `${tex}\n` : '', cited: [...used] }
}

/* ------------------------------------------------------------------- HTML */

export interface HtmlOptions {
  byKey: Map<string, Source>
  style: CitationStyle
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Colour and font come from the editor's textStyle mark. Only plain values pass, so a stored
// document can never carry markup into the preview through a style attribute.
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\))$/
const SAFE_FONT = /^[\w\s,'"-]{1,80}$/

/** The colour and font of a text node as inline CSS, or an empty string. */
export function textStyleCss(n: TipTapNode): { color?: string; fontFamily?: string } {
  const mark = n.marks?.find((m) => m.type === 'textStyle')
  const color = mark?.attrs?.color
  const font = mark?.attrs?.fontFamily
  return {
    ...(typeof color === 'string' && SAFE_COLOR.test(color.trim()) ? { color: color.trim() } : {}),
    ...(typeof font === 'string' && SAFE_FONT.test(font.trim()) ? { fontFamily: font.trim() } : {}),
  }
}

const safeHref = (href: unknown) => (typeof href === 'string' && /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : null)

function inlineHtml(nodes: TipTapNode[] | undefined, opts: HtmlOptions, numbers: Map<string, number>): string {
  let out = ''
  for (const n of nodes ?? []) {
    if (n.type === 'text') {
      let t = hasMark(n, 'code') ? `<code>${esc(n.text ?? '')}</code>` : esc(n.text ?? '')
      if (hasMark(n, 'bold')) t = `<strong>${t}</strong>`
      if (hasMark(n, 'italic')) t = `<em>${t}</em>`
      if (hasMark(n, 'underline')) t = `<u>${t}</u>`
      if (hasMark(n, 'strike')) t = `<s>${t}</s>`
      const css = textStyleCss(n)
      const style = [css.color && `color:${css.color}`, css.fontFamily && `font-family:${css.fontFamily.replace(/"/g, "'")}`].filter(Boolean).join(';')
      if (style) t = `<span style="${style}">${t}</span>`
      const href = safeHref(n.marks?.find((m) => m.type === 'link')?.attrs?.href)
      if (href) t = `<a href="${esc(href)}" rel="noopener noreferrer">${t}</a>`
      out += t
    } else if (n.type === 'citation') {
      const c = citationText(n, opts.byKey, opts.style, numbers)
      out += `<span class="cite${c.missing ? ' cite-missing' : ''}">${esc(c.text)}</span>`
    } else if (n.type === 'hardBreak') out += '<br>'
    else out += inlineHtml(n.content, opts, numbers)
  }
  return out
}

const ALIGN = new Set(['left', 'center', 'right', 'justify'])
const alignStyle = (n: TipTapNode) => {
  const a = n.attrs?.textAlign
  return typeof a === 'string' && ALIGN.has(a) && a !== 'left' ? ` style="text-align:${a}"` : ''
}

function blocksHtml(nodes: TipTapNode[] | undefined, opts: HtmlOptions, numbers: Map<string, number>): string {
  let out = ''
  for (const n of nodes ?? []) {
    if (n.type === 'heading') {
      const level = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1) || 1))
      out += `<h${level}${alignStyle(n)}>${inlineHtml(n.content, opts, numbers)}</h${level}>`
    } else if (n.type === 'paragraph') {
      const inner = inlineHtml(n.content, opts, numbers)
      if (inner) out += `<p${alignStyle(n)}>${inner}</p>`
    } else if (n.type === 'bulletList' || n.type === 'orderedList') {
      const tag = n.type === 'bulletList' ? 'ul' : 'ol'
      out += `<${tag}>${(n.content ?? []).map((li) => `<li>${(li.content ?? []).map((c) => (c.type === 'paragraph' ? inlineHtml(c.content, opts, numbers) : blocksHtml([c], opts, numbers))).join('')}</li>`).join('')}</${tag}>`
    } else if (n.type === 'blockquote') out += `<blockquote>${blocksHtml(n.content, opts, numbers)}</blockquote>`
    else if (n.type === 'codeBlock') out += `<pre><code>${esc(collect(n.content))}</code></pre>`
    else if (n.type === 'horizontalRule') out += '<hr>'
    else if (n.content) out += blocksHtml(n.content, opts, numbers)
  }
  return out
}

/** The document as HTML, with each citation written out in the chosen style. */
export function docToHtml(doc: TipTapDoc, opts: HtmlOptions): string {
  return blocksHtml(doc.content, opts, citationNumbers(collectCitedKeys(doc)))
}
