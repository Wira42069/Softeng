import type {
  OutlineItem,
  ParagraphWorkspaceItem,
  PreviewBlock,
  SentenceItem,
  TipTapDoc,
  TipTapNode,
} from '../types'

import { api } from './api'
import { splitToSentences } from './sentences'
import { buildReferences } from './citations'
import { citationNumbers, citationText, collectCitedKeys, sourcesByKey } from './shared/citations'
import { countWords as countWordsShared, docToHtml as docToHtmlShared, docToPlainText, docToText as docToTextShared } from './shared/convert'
import { getParagraphWorkspaces as getParagraphWorkspacesShared, updateParagraphSentences as updateParagraphSentencesShared } from './shared/structure'
import type { CitationStyle, Source } from './shared/types'

export const emptyDoc: TipTapDoc = {
  type: 'doc',
  content: [],
}

/* ---------------------------- */
/* NORMALIZATION                */
/* ---------------------------- */

export function normalizeDoc(value: unknown): TipTapDoc {
  if (
    value &&
    typeof value === 'object' &&
    (value as TipTapDoc).type === 'doc' &&
    Array.isArray((value as TipTapDoc).content)
  ) {
    const result = sanitizeDoc(value as TipTapDoc)
    console.log('normalizeDoc output:', result)
    return result
  }
  return emptyDoc
}

export function ensureParagraphWorkspaces(doc: TipTapDoc): TipTapDoc {
  const newContent: TipTapNode[] = []
  for (let i = 0; i < doc.content.length; i++) {
    const node = doc.content[i]
    newContent.push(node)
    if (node.type === 'heading') {
      const nextNode = doc.content[i + 1]
      if (!nextNode || nextNode.type !== 'paragraph') {
        newContent.push({ type: 'paragraph', content: [] })
      }
    }
  }
  return { type: 'doc', content: newContent }
}

/* ---------------------------- */
/* TEXT UTILITIES              */
/* ---------------------------- */

// The words a reader sees. Citation chips are not words, and neither is the full stop left after one.
export function docToText(doc: TipTapDoc): string {
  return docToPlainText(doc)
}

export function countWords(doc: TipTapDoc): number {
  return countWordsShared(doc)
}

// How many times the document cites each source, by citeKey.
export function citationCounts(doc: TipTapDoc): Map<string, number> {
  const counts = new Map<string, number>()
  const walk = (nodes: TipTapNode[] | undefined) => {
    for (const node of nodes ?? []) {
      if (node.type === 'citation' && typeof node.attrs?.citeKey === 'string') {
        counts.set(node.attrs.citeKey, (counts.get(node.attrs.citeKey) ?? 0) + 1)
      }
      walk(node.content)
    }
  }
  walk(doc.content)
  return counts
}

// The text with each citation written out in the chosen style, followed by the reference list:
// what Copy and the .txt export give.
export function docToExportText(doc: TipTapDoc, sources: Source[], style: CitationStyle): string {
  const body = docToTextShared(doc, sourcesByKey(sources), style)
  const refs = buildReferences(doc, sources, style)
  return refs.entries.length ? `${body}\n\n${refs.title}\n\n${refs.entries.join('\n')}` : body
}

export function countCharacters(doc: TipTapDoc): number {
  return docToText(doc).length
}

export function serializeDoc(doc: TipTapDoc): string {
  return JSON.stringify(doc)
}

/* ---------------------------- */
/* SENTENCE UTILITIES          */
/* ---------------------------- */

export function docToSentenceItems(doc: TipTapDoc): SentenceItem[] {
  const sentences: SentenceItem[] = []
  let idCounter = 0
  let paragraphIndex = 0

  for (const node of doc.content) {
    if (node.type === 'paragraph') {
      const text = collectText(node.content)

      const rawSentences =
        splitToSentences(text, `paragraph-${paragraphIndex}`, paragraphIndex,)

      rawSentences.forEach(
        (s, sentenceIndex) => {
          sentences.push({
            id: `sent-${idCounter++}`,
            text: s.text,
            paragraphIndex,
            sentenceIndex,
          })
        },
      )

      paragraphIndex++
    }
  }
  return sentences
}

export function sentencesToDoc(sentences: SentenceItem[]): TipTapDoc {
  const paragraphs: TipTapNode[] = []
  let currentPara = ''
  for (const sent of sentences) {
    currentPara += sent.text + ' '
    if (currentPara.length > 300 || sent.text.endsWith('.') || sent.text.endsWith('?') || sent.text.endsWith('!')) {
      paragraphs.push({
        type: 'paragraph',
        content: [{ type: 'text', text: currentPara.trim() }]
      })
      currentPara = ''
    }
  }
  if (currentPara.trim()) {
    paragraphs.push({
      type: 'paragraph',
      content: [{ type: 'text', text: currentPara.trim() }]
    })
  }
  return { type: 'doc', content: paragraphs }
}

// Pro-only. Goes through the shared axios client so it uses the configured API base URL and
// sends the login cookie. Throws an axios error on 401/403/429; see errorCode() in lib/me.ts.
export async function makeSentenceVariations(
  sentence: string,
): Promise<string> {
  const res = await api.post<{ variation: string }>('/api/rewrite', { sentence })
  return res.data.variation
}

/* ---------------------------- */
/* OUTLINE MANIPULATION        */
/* ---------------------------- */

export function extractOutline(doc: TipTapDoc): OutlineItem[] {
  const items = doc.content.flatMap((node, i) => {
    if (node.type !== 'heading') return []
    const id = String(node.attrs?.id ?? `heading-${i}`)
    const level = Number(node.attrs?.level ?? 1) || 1
    return {
      id,
      title: collectText(node.content).trim(),
      level,
      blockIndex: i,
    }
  })
  return items.length ? items : [{ id: 'empty', title: 'Draft', level: 1, blockIndex: -1 }]
}

export function addOutlineHeading(doc: TipTapDoc, level: number, afterBlockIndex?: number): TipTapDoc {
  const newHeading: TipTapNode = {
    type: 'heading',
    attrs: { level, id: `heading-${Date.now()}` },
    content: [{ type: 'text', text: 'New Heading' }]
  }
  const insertIndex = afterBlockIndex !== undefined ? afterBlockIndex + 1 : doc.content.length
  const newContent = [...doc.content]
  newContent.splice(insertIndex, 0, newHeading)
  newContent.splice(insertIndex + 1, 0, { type: 'paragraph', content: [] })
  return { type: 'doc', content: newContent }
}

export function renameOutlineHeading(doc: TipTapDoc, blockIndex: number, newTitle: string): TipTapDoc {
  const node = doc.content[blockIndex]
  if (!node || node.type !== 'heading') return doc
  const updatedNode = {
    ...node,
    content: [{ type: 'text', text: newTitle }]
  }
  const newContent = [...doc.content]
  newContent[blockIndex] = updatedNode
  return { type: 'doc', content: newContent }
}

export function moveOutlineBlock(
  doc: TipTapDoc,
  fromBlockIndex: number,
  toBlockIndex: number,
): TipTapDoc {
  const sections: TipTapNode[][] = []

  let i = 0

  while (i < doc.content.length) {
    const node = doc.content[i]

    if (node.type !== 'heading') {
      i++
      continue
    }

    const section: TipTapNode[] = [node]

    let j = i + 1

    while (
      j < doc.content.length &&
      doc.content[j].type !== 'heading'
    ) {
      section.push(doc.content[j])
      j++
    }

    sections.push(section)
    i = j
  }

  const fromSectionIndex = sections.findIndex(
    section =>
      doc.content[fromBlockIndex] === section[0],
  )

  const toSectionIndex = sections.findIndex(
    section =>
      doc.content[toBlockIndex] === section[0],
  )

  if (
    fromSectionIndex === -1 ||
    toSectionIndex === -1
  ) {
    return doc
  }

  const [moved] = sections.splice(
    fromSectionIndex,
    1,
  )

  sections.splice(
    toSectionIndex,
    0,
    moved,
  )

  return {
    type: 'doc',
    content: sections.flat(),
  }
}

export function deleteOutlineBlock(doc: TipTapDoc, blockIndex: number): TipTapDoc {
  const newContent = [...doc.content]
  newContent.splice(blockIndex, 1)
  return { type: 'doc', content: newContent }
}

/* ---------------------------- */
/* WORKSPACE                   */
/* ---------------------------- */

// The sections of the document, each with its sentences. Text before the first heading is a section
// of its own. Sentences carry their citations as [@key] tokens (see lib/shared/structure.ts).
export function getParagraphWorkspaces(doc: TipTapDoc): ParagraphWorkspaceItem[] {
  return getParagraphWorkspacesShared(doc)
}

// Writes edited sentences back into their paragraphs. Citations, bold and italics survive.
export function updateParagraphSentences(
  doc: TipTapDoc,
  _headingId: string,
  newSentences: SentenceItem[],
): TipTapDoc {
  return updateParagraphSentencesShared(doc, newSentences)
}

export function updateParagraphText(
  doc: TipTapDoc,
  headingId: string,
  text: string,
): TipTapDoc {
  const nodes = [...doc.content]
  const headingIndex = nodes.findIndex(n => n.type === 'heading' && n.attrs?.id === headingId)
  if (headingIndex === -1) return doc

  const paragraphIndex = headingIndex + 1
  if (paragraphIndex >= nodes.length || nodes[paragraphIndex].type !== 'paragraph') return doc

  // Update the paragraph content and remove stale sentenceItems
  const updatedParagraph: TipTapNode = {
    ...nodes[paragraphIndex],
    content: text ? [{ type: 'text', text }] : [],
  }

  const newContent = [...nodes]
  newContent[paragraphIndex] = updatedParagraph
  return { type: 'doc', content: newContent }
}

/* ---------------------------- */
/* PREVIEW & EXPORT            */
/* ---------------------------- */

// The document as HTML for the preview and the PDF export: citations written out in the chosen style,
// font, colour, underline and alignment kept, everything escaped.
export function docToHtml(doc: TipTapDoc, sources: Source[] = [], style: CitationStyle = 'apa'): string {
  return docToHtmlShared(doc, { byKey: sourcesByKey(sources), style })
}

export function docToPreviewBlocks(doc: TipTapDoc): PreviewBlock[] {
  return doc.content.flatMap((node, i): PreviewBlock[] => {
    const text = collectText(node.content).trim()
    if (!text) return []
    return node.type === 'heading'
      ? [{ id: `preview-${i}`, type: 'heading', level: Number(node.attrs?.level ?? 1) || 1, text }]
      : [{ id: `preview-${i}`, type: 'paragraph', level: 1, text }]
  })
}

// A DOCX of the draft. Citations are written out in the chosen style and the reference list is
// appended, so it reads the same as the preview and the PDF. Bold, italic, underline, colour, font,
// alignment, headings, lists and quotes are kept.
export async function buildDocxBlob(
  title: string,
  doc: TipTapDoc,
  ctx: { sources: Source[]; style: CitationStyle } = { sources: [], style: 'apa' },
): Promise<Blob> {
  const docx = await import('docx')
  const byKey = sourcesByKey(ctx.sources)
  const numbers = citationNumbers(collectCitedKeys(doc))

  const alignments: Record<string, (typeof docx.AlignmentType)[keyof typeof docx.AlignmentType]> = {
    center: docx.AlignmentType.CENTER,
    right: docx.AlignmentType.RIGHT,
    justify: docx.AlignmentType.JUSTIFIED,
  }
  const headings = [
    docx.HeadingLevel.HEADING_1,
    docx.HeadingLevel.HEADING_2,
    docx.HeadingLevel.HEADING_3,
    docx.HeadingLevel.HEADING_4,
    docx.HeadingLevel.HEADING_5,
    docx.HeadingLevel.HEADING_6,
  ]

  const hex = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(value.trim())
    if (!m) return undefined
    return (m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]).toUpperCase()
  }
  const firstFont = (value: unknown): string | undefined =>
    typeof value === 'string' ? value.split(',')[0].replace(/['"]/g, '').trim() || undefined : undefined

  function runs(nodes: TipTapNode[] | undefined): InstanceType<typeof docx.TextRun>[] {
    const out: InstanceType<typeof docx.TextRun>[] = []
    for (const node of nodes ?? []) {
      if (node.type === 'text') {
        const has = (type: string) => node.marks?.some((m) => m.type === type)
        const style = node.marks?.find((m) => m.type === 'textStyle')?.attrs
        out.push(
          new docx.TextRun({
            text: node.text ?? '',
            bold: has('bold'),
            italics: has('italic'),
            underline: has('underline') ? {} : undefined,
            strike: has('strike'),
            color: hex(style?.color),
            font: firstFont(style?.fontFamily),
          }),
        )
      } else if (node.type === 'citation') {
        out.push(new docx.TextRun({ text: citationText(node, byKey, ctx.style, numbers).text }))
      } else if (node.type === 'hardBreak') {
        out.push(new docx.TextRun({ text: '', break: 1 }))
      } else {
        out.push(...runs(node.content))
      }
    }
    return out
  }

  const alignmentOf = (node: TipTapNode) => {
    const value = node.attrs?.textAlign
    return typeof value === 'string' ? alignments[value] : undefined
  }

  const children: InstanceType<typeof docx.Paragraph>[] = [
    new docx.Paragraph({ heading: docx.HeadingLevel.TITLE, children: [new docx.TextRun({ text: title })] }),
  ]

  function listItems(list: TipTapNode, level: number) {
    const ordered = list.type === 'orderedList'
    ;(list.content ?? []).forEach((item, index) => {
      for (const child of item.content ?? []) {
        if (child.type === 'bulletList' || child.type === 'orderedList') {
          listItems(child, level + 1)
        } else {
          const marker = ordered ? [new docx.TextRun({ text: `${index + 1}. ` })] : []
          children.push(
            new docx.Paragraph({
              children: [...marker, ...runs(child.content)],
              ...(ordered ? { indent: { left: 720 * (level + 1), hanging: 360 } } : { bullet: { level } }),
            }),
          )
        }
      }
    })
  }

  function block(node: TipTapNode, quoted = false) {
    if (node.type === 'heading') {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1) || 1))
      children.push(new docx.Paragraph({ heading: headings[level - 1], alignment: alignmentOf(node), children: runs(node.content) }))
    } else if (node.type === 'paragraph') {
      children.push(
        new docx.Paragraph({
          alignment: alignmentOf(node),
          ...(quoted ? { indent: { left: 720 } } : {}),
          children: runs(node.content),
        }),
      )
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      listItems(node, 0)
    } else if (node.type === 'blockquote') {
      for (const child of node.content ?? []) block(child, true)
    } else if (node.type === 'codeBlock') {
      children.push(new docx.Paragraph({ children: [new docx.TextRun({ text: docToPlainText({ type: 'doc', content: node.content ?? [] }), font: 'Courier New' })] }))
    }
  }

  for (const node of doc.content) block(node)

  // Bibliography. Hanging indent matches APA/MLA reference-list layout.
  const refs = buildReferences(doc, ctx.sources, ctx.style)
  if (refs.entries.length > 0) {
    children.push(new docx.Paragraph({ heading: docx.HeadingLevel.HEADING_2, children: [new docx.TextRun({ text: refs.title })] }))
    for (const entry of refs.entries) {
      children.push(new docx.Paragraph({ indent: { left: 720, hanging: 720 }, children: [new docx.TextRun({ text: entry })] }))
    }
  }

  return await docx.Packer.toBlob(new docx.Document({ sections: [{ children }] }))
}

/* ---------------------------- */
/* HELPERS                     */
/* ---------------------------- */

function collectText(nodes: TipTapNode[] = []): string {
  return nodes.map(n => n.text ?? collectText(n.content)).join(' ')
}


function sanitizeDoc(doc: TipTapDoc): TipTapDoc {
  return {
    type: 'doc',
    content: doc.content
      .map((node, index) => sanitizeNode(node, index))
      .filter(Boolean) as TipTapNode[],
  }
}

function sanitizeNode(
  node: TipTapNode,
  index = 0,
): TipTapNode | null {
  if (node.type === 'text') {
    if (!node.text?.length) return null

    return {
      ...node,
      marks: node.marks,
    }
  }

  if (node.type === 'heading') {
    return {
      ...node,
      attrs: {
        ...node.attrs,
        id: node.attrs?.id ?? `heading-${index}`,
      },
      content: node.content
        ?.map((child, childIndex) => sanitizeNode(child, childIndex))
        .filter(Boolean) as TipTapNode[],
    }
  }

  return {
    ...node,
    content: node.content
      ?.map((child, childIndex) => sanitizeNode(child, childIndex))
      .filter(Boolean) as TipTapNode[],
  }
}