/* eslint-disable react-refresh/only-export-components -- the node extension and its chip live together; the store functions are tiny helpers for it */
import { useSyncExternalStore } from 'react'
import { Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, type NodeViewProps } from '@tiptap/react'
import { citationNumbers, citationText, collectCitedKeys, sourcesByKey } from '../lib/shared/citations'
import type { CitationStyle, Source, TipTapDoc } from '../lib/shared/types'

// A citation is a small inline node that points at a source by its citeKey. It is drawn in the
// active style (APA 7, IEEE or MLA 9) from the source list, so changing the style or editing a
// source updates every citation at once, and the text it exports is the same text you see.

interface CitationContext {
  byKey: Map<string, Source>
  style: CitationStyle
  numbers: Map<string, number>
}

let context: CitationContext = { byKey: new Map(), style: 'apa', numbers: new Map() }
let signature = ''
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const snapshot = () => context

// Called by the editor whenever the sources, the style or the document change. It only wakes the
// citations when what they show could differ.
export function setCitationContext(sources: Source[], style: CitationStyle, doc: TipTapDoc) {
  const cited = collectCitedKeys(doc)
  const next = `${style}|${cited.join(',')}|${JSON.stringify(sources.map((s) => [s.citeKey, s.authors, s.title, s.year]))}`
  if (next === signature) return
  signature = next
  context = { byKey: sourcesByKey(sources), style, numbers: citationNumbers(cited) }
  listeners.forEach((listener) => listener())
}

export function citationLabel(citeKey: string, locator?: string | null): { text: string; missing: boolean } {
  return citationText({ type: 'citation', attrs: { citeKey, ...(locator ? { locator } : {}) } }, context.byKey, context.style, context.numbers)
}

function CitationChip({ node, selected }: NodeViewProps) {
  const ctx = useSyncExternalStore(subscribe, snapshot)
  const key = String(node.attrs.citeKey ?? '')
  const locator = typeof node.attrs.locator === 'string' ? node.attrs.locator : undefined
  const { text, missing } = citationText({ type: 'citation', attrs: { citeKey: key, ...(locator ? { locator } : {}) } }, ctx.byKey, ctx.style, ctx.numbers)
  return (
    <NodeViewWrapper
      as="span"
      className={`cite-chip${missing ? ' cite-chip-missing' : ''}${selected ? ' is-selected' : ''}`}
      data-citation={key}
      contentEditable={false}
      title={missing ? 'This citation has no source. Add the source again or delete the citation.' : 'Click to edit the page or section'}
    >
      {text}
    </NodeViewWrapper>
  )
}

export const CitationNode = Node.create({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      citeKey: { default: '' },
      locator: { default: null },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-citation]',
        getAttrs: (element) => ({
          citeKey: element.getAttribute('data-citation') ?? '',
          locator: element.getAttribute('data-locator') || null,
        }),
      },
    ]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-citation': node.attrs.citeKey,
        ...(node.attrs.locator ? { 'data-locator': node.attrs.locator } : {}),
        class: 'cite-chip',
      }),
      citationLabel(String(node.attrs.citeKey ?? ''), node.attrs.locator as string | null).text,
    ]
  },

  // Copied as text, a citation is its Pandoc token, which pastes back in as a citation.
  renderText({ node }) {
    const loc = typeof node.attrs.locator === 'string' && node.attrs.locator ? `, ${node.attrs.locator}` : ''
    return `[@${node.attrs.citeKey}${loc}]`
  },

  addNodeView() {
    return ReactNodeViewRenderer(CitationChip)
  },
})
