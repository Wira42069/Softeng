import { useEffect, useRef, useState } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Plus, Trash2 } from 'lucide-react'
import { docToHtml, getParagraphWorkspaces } from '../lib/document'
import { applySectionSentences, fillEmptySection, paragraphLength, splitToSentences } from '../lib/shared/structure'
import type { AiAction } from '../lib/shared/types'
import type { EditorMode, ParagraphWorkspaceItem, SentenceItem, TipTapDoc } from '../types'
import { referencesHtmlFor, type CitationStyle, type Source } from '../lib/citations'
import RichTextEditorPanel from './RichTextEditorPanel'

interface EditorPanelProps {
  activeSentenceId: string | null
  content: TipTapDoc
  focusMode: boolean
  mode: EditorMode
  sources: Source[]
  citationStyle: CitationStyle
  onContentChange: (content: TipTapDoc) => void
  onSentenceSelect: (sentence: SentenceItem | null) => void
  onFocusModeToggle: () => void
  onOpenSource?: (citeKey: string) => void
  /** Opens the Assistant on an action with some text already in it. */
  onAsk?: (action: AiAction, text: string) => void
}

export default function EditorPanel(props: EditorPanelProps) {
  const { activeSentenceId, content, focusMode, mode, sources, citationStyle, onContentChange, onSentenceSelect, onFocusModeToggle, onOpenSource, onAsk } = props

  if (mode === 'editing') {
    return (
      <SentenceEditor
        activeSentenceId={activeSentenceId}
        content={content}
        onContentChange={onContentChange}
        onSentenceSelect={onSentenceSelect}
        onAsk={onAsk}
      />
    )
  }

  if (mode === 'preview') {
    return <PreviewPane content={content} sources={sources} citationStyle={citationStyle} />
  }

  return (
    <RichTextEditorPanel
      content={content}
      focusMode={focusMode}
      sources={sources}
      citationStyle={citationStyle}
      onContentChange={onContentChange}
      onFocusModeToggle={onFocusModeToggle}
      onOpenSource={onOpenSource}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Refine: the sentence editor                                         */
/* ------------------------------------------------------------------ */
//
// Every sentence is a row with an id of its own that never changes while the row lives, so typing,
// splitting or rewording never remounts a textarea, drops focus or detaches the selected sentence
// (and its variations) from the row it belongs to. Typing only changes the row; the document is
// written when the writer pauses, leaves the row, or moves on.
//
// A row that is empty while it is selected stays: the writer is about to type into it. It goes only
// once it is empty and the sentence is no longer selected.

interface Row {
  uid: string
  text: string
  /** The text last written to the document; Escape goes back to it. */
  base: string
}
type RowsMap = Record<string, Row[]>

let uidCounter = 0
const newUid = () => `row-${++uidCounter}`
const oneLine = (s: string) => s.replace(/\s*\n+\s*/g, ' ')

// Rows for the document's sections. A row keeps its id when it is still at the same place.
function seedRows(sections: ParagraphWorkspaceItem[], previous: RowsMap): RowsMap {
  const next: RowsMap = {}
  for (const section of sections) {
    const old = previous[section.id] ?? []
    next[section.id] = section.sentences.map((s, i) => ({ uid: old[i]?.uid ?? newUid(), text: s.text, base: s.text }))
  }
  return next
}

// Writes a section's rows into the document. Empty rows contribute nothing.
function writeSection(doc: TipTapDoc, sectionId: string, list: Row[]): TipTapDoc {
  const section = getParagraphWorkspaces(doc).find((s) => s.id === sectionId)
  if (!section) return doc
  const ordered: SentenceItem[] = list.filter((r) => r.text.trim()).map((r, i) => ({ id: r.uid, text: r.text.trim(), paragraphIndex: 0, sentenceIndex: i }))
  if (!section.sentences.length) return ordered.length ? fillEmptySection(doc, section.headingId, ordered.map((s) => s.text).join(' ')) : doc
  return applySectionSentences(doc, section, ordered)
}

const sameDoc = (a: TipTapDoc, b: TipTapDoc) => a === b || JSON.stringify(a) === JSON.stringify(b)

const sentenceOf = (row: Row, index: number): SentenceItem => ({ id: row.uid, text: row.text, paragraphIndex: 0, sentenceIndex: index })

function SentenceEditor({
  activeSentenceId,
  content,
  onContentChange,
  onSentenceSelect,
  onAsk,
}: {
  activeSentenceId: string | null
  content: TipTapDoc
  onContentChange: (content: TipTapDoc) => void
  onSentenceSelect: (sentence: SentenceItem | null) => void
  onAsk?: (action: AiAction, text: string) => void
}) {
  const sections = getParagraphWorkspaces(content)

  const [rows, setRows] = useState<RowsMap>(() => seedRows(sections, {}))
  // The document the rows were last made from, and the last one this editor wrote. A document that is
  // neither came from elsewhere (a variation, an AI reply, a restored version) and the rows follow it.
  const [seeded, setSeeded] = useState(content)
  const [emitted, setEmitted] = useState(content)

  const rowsRef = useRef(rows)
  const docRef = useRef(content)
  const trustedRef = useRef(content)
  const activeRef = useRef<string | null>(activeSentenceId)
  const dirty = useRef(new Set<string>())
  const timers = useRef<Record<string, number>>({})
  const latest = useRef({ content, onContentChange, onSentenceSelect })

  if (content !== seeded && content !== emitted) {
    setRows(seedRows(sections, rows))
    setSeeded(content)
  }

  // The refs follow the committed state: the rows, and (after the rows were rebuilt from a document
  // that came from elsewhere) the document the unmount flush may trust.
  useEffect(() => {
    rowsRef.current = rows
  }, [rows])
  useEffect(() => {
    trustedRef.current = seeded
  }, [seeded])

  useEffect(() => {
    docRef.current = content
    latest.current = { content, onContentChange, onSentenceSelect }
    activeRef.current = activeSentenceId
  })

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  function setRowsNow(next: RowsMap) {
    rowsRef.current = next
    setRows(next)
  }

  // Writes one section of the document from its rows.
  function flushSection(sectionId: string) {
    window.clearTimeout(timers.current[sectionId])
    delete timers.current[sectionId]
    dirty.current.delete(sectionId)
    const next = writeSection(docRef.current, sectionId, rowsRef.current[sectionId] ?? [])
    if (sameDoc(next, docRef.current)) return
    docRef.current = next
    trustedRef.current = next
    setEmitted(next)
    latest.current.onContentChange(next)
    setRowsNow({
      ...rowsRef.current,
      [sectionId]: (rowsRef.current[sectionId] ?? []).map((r) => ({ ...r, base: r.text.trim() })),
    })
  }

  function schedule(sectionId: string) {
    dirty.current.add(sectionId)
    window.clearTimeout(timers.current[sectionId])
    timers.current[sectionId] = window.setTimeout(() => flushSection(sectionId), 900)
  }

  const find = (uid: string) => {
    for (const [sectionId, list] of Object.entries(rowsRef.current)) {
      const index = list.findIndex((r) => r.uid === uid)
      if (index >= 0) return { sectionId, list, index, row: list[index] }
    }
    return null
  }

  // The sentence the writer leaves: empty, it goes; with several sentences typed into it, they split.
  function finishRow(uid: string) {
    const hit = find(uid)
    if (!hit) return
    const { sectionId, list, row } = hit
    let next = list
    if (!row.text.trim()) next = list.filter((r) => r.uid !== uid)
    else {
      const parts = splitToSentences(row.text.trim(), 'row', 0)
      if (parts.length > 1) next = list.flatMap((r) => (r.uid === uid ? parts.map((p, i) => ({ uid: i === 0 ? uid : newUid(), text: p.text, base: p.text })) : [r]))
    }
    if (next !== list) setRowsNow({ ...rowsRef.current, [sectionId]: next })
    flushSection(sectionId)
  }

  function select(uid: string | null) {
    const previous = activeRef.current
    if (previous === uid) return
    if (previous) finishRow(previous)
    activeRef.current = uid
    if (!uid) {
      latest.current.onSentenceSelect(null)
      return
    }
    const hit = find(uid)
    latest.current.onSentenceSelect(hit ? sentenceOf(hit.row, hit.index) : null)
  }

  function changeRow(uid: string, text: string) {
    const hit = find(uid)
    if (!hit) return
    const value = oneLine(text)
    setRowsNow({ ...rowsRef.current, [hit.sectionId]: hit.list.map((r) => (r.uid === uid ? { ...r, text: value } : r)) })
    schedule(hit.sectionId)
    if (activeRef.current === uid) latest.current.onSentenceSelect(sentenceOf({ ...hit.row, text: value }, hit.index))
  }

  function deleteRow(uid: string) {
    const hit = find(uid)
    if (!hit) return
    setRowsNow({ ...rowsRef.current, [hit.sectionId]: hit.list.filter((r) => r.uid !== uid) })
    flushSection(hit.sectionId)
    if (activeRef.current === uid) {
      activeRef.current = null
      latest.current.onSentenceSelect(null)
    }
  }

  function addRow(sectionId: string) {
    const row: Row = { uid: newUid(), text: '', base: '' }
    if (activeRef.current) finishRow(activeRef.current)
    setRowsNow({ ...rowsRef.current, [sectionId]: [...(rowsRef.current[sectionId] ?? []), row] })
    activeRef.current = row.uid
    latest.current.onSentenceSelect(sentenceOf(row, (rowsRef.current[sectionId] ?? []).length - 1))
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>(`[data-row="${row.uid}"] textarea`)?.focus(), 0)
  }

  function reorder(sectionId: string, event: DragEndEvent) {
    const from = String(event.active.id)
    const to = event.over ? String(event.over.id) : null
    const list = rowsRef.current[sectionId] ?? []
    const a = list.findIndex((r) => r.uid === from)
    const b = to ? list.findIndex((r) => r.uid === to) : -1
    if (a < 0 || b < 0 || a === b) return
    setRowsNow({ ...rowsRef.current, [sectionId]: arrayMove(list, a, b) })
    flushSection(sectionId)
  }

  // The Variations tab replaces the selected sentence's text; the row takes it and the document follows.
  useEffect(() => {
    function onReplace(event: Event) {
      const detail = (event as CustomEvent<{ id: string; text: string }>).detail
      const hit = detail ? find(detail.id) : null
      if (!hit) return
      const value = oneLine(detail.text)
      setRowsNow({ ...rowsRef.current, [hit.sectionId]: hit.list.map((r) => (r.uid === detail.id ? { ...r, text: value } : r)) })
      flushSection(hit.sectionId)
      if (activeRef.current === detail.id) latest.current.onSentenceSelect(sentenceOf({ ...hit.row, text: value }, hit.index))
    }
    function onGoto(event: Event) {
      const blockIndex = (event as CustomEvent<{ blockIndex: number }>).detail?.blockIndex
      document.getElementById(`w-sec-heading-${blockIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    window.addEventListener('flowdraft:replace-sentence', onReplace)
    window.addEventListener('flowdraft:goto-heading', onGoto)
    return () => {
      window.removeEventListener('flowdraft:replace-sentence', onReplace)
      window.removeEventListener('flowdraft:goto-heading', onGoto)
    }
    // The handlers read everything through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The selected row went away with a change that came from elsewhere.
  useEffect(() => {
    if (activeSentenceId && !find(activeSentenceId)) latest.current.onSentenceSelect(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSentenceId, rows])

  // Leaving Refine (or the chapter): pending edits are written, and an empty selected sentence goes.
  useEffect(() => {
    const pending = timers.current
    return () => {
      if (latest.current.content !== trustedRef.current) return
      const active = activeRef.current
      for (const id of [...dirty.current]) flushSection(id)
      if (active) finishRow(active)
      Object.values(pending).forEach((t) => window.clearTimeout(t))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!sections.length) {
    return (
      <div className="w-desk">
        <section className="w-empty">Write a few sentences in the Write view, then come back here to refine them.</section>
      </div>
    )
  }

  return (
    <div
      className="w-desk"
      onMouseDown={(event) => {
        const target = event.target as HTMLElement
        if (target.classList.contains('w-desk') || target.classList.contains('w-refine')) select(null)
      }}
    >
      <div className="w-refine">
        <p className="w-hint">
          Click a sentence to work on it. A citation shows as [@key]; keep it in the sentence it supports and it stays a citation. An empty sentence stays while it is selected and goes when you select something else.
        </p>
        {sections.map((section) => {
          const list = rows[section.id] ?? []
          const words = section.wordCount
          const length = paragraphLength(words)
          return (
            <article key={section.id} id={`w-sec-${section.headingId}`} className="w-section">
              <header className="w-section-head">
                <span className="w-section-kind">{section.level === 0 ? 'Opening' : section.level === 1 ? 'Chapter' : section.level === 2 ? 'Subchapter' : 'Section'}</span>
                <h3>{section.level === 0 ? 'Text before the first heading' : section.title || 'Untitled'}</h3>
                <span className="w-section-meta">
                  {words} words
                  <span className={`w-pill is-${section.lengthStatus}`} title={length.hint}>{length.label}</span>
                </span>
                {onAsk && words > 0 && (
                  <span className="w-section-tools">
                    <button type="button" className="w-btn w-btn-quiet w-btn-sm" onClick={() => onAsk('tighten', section.text)}>Tighten</button>
                    <button type="button" className="w-btn w-btn-quiet w-btn-sm" onClick={() => onAsk('check_claims', section.text)}>Check claims</button>
                  </span>
                )}
              </header>

              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(event) => reorder(section.id, event)}>
                <SortableContext items={list.map((r) => r.uid)} strategy={verticalListSortingStrategy}>
                  {list.map((row) => (
                    <SentenceRow
                      key={row.uid}
                      row={row}
                      active={row.uid === activeSentenceId}
                      onSelect={() => select(row.uid)}
                      onChange={(text) => changeRow(row.uid, text)}
                      onCommit={() => flushSection(section.id)}
                      onRevert={() => changeRow(row.uid, row.base)}
                      onDelete={() => deleteRow(row.uid)}
                      onRephrase={onAsk ? () => onAsk('variations', row.text) : undefined}
                    />
                  ))}
                </SortableContext>
              </DndContext>

              <button type="button" className="w-add" onClick={() => addRow(section.id)}>
                <Plus size={13} /> Add sentence
              </button>
            </article>
          )
        })}
      </div>
    </div>
  )
}

function SentenceRow({
  row,
  active,
  onSelect,
  onChange,
  onCommit,
  onRevert,
  onDelete,
  onRephrase,
}: {
  row: Row
  active: boolean
  onSelect: () => void
  onChange: (text: string) => void
  onCommit: () => void
  onRevert: () => void
  onDelete: () => void
  onRephrase?: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: row.uid })
  const textarea = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [row.text])

  const empty = row.text.trim() === ''

  return (
    <div
      ref={setNodeRef}
      data-row={row.uid}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`w-sentence${active ? ' is-active' : ''}${empty ? ' is-empty' : ''}`}
      onMouseDown={(event) => {
        // Clicking anywhere on the row selects it and puts the cursor in it.
        if ((event.target as HTMLElement).closest('button')) return
        onSelect()
        if (event.target !== textarea.current) {
          event.preventDefault()
          textarea.current?.focus()
        }
      }}
    >
      <button type="button" className="w-handle" aria-label="Drag to reorder" {...attributes} {...listeners}>
        <GripVertical size={14} />
      </button>
      <textarea
        ref={textarea}
        value={row.text}
        rows={1}
        aria-label="Sentence"
        className="w-sent-text"
        placeholder={active ? 'Empty sentence. Type to write it, or select another sentence to remove it.' : 'Empty sentence'}
        onFocus={onSelect}
        onBlur={onCommit}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            onRevert()
          } else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            event.currentTarget.blur()
          }
        }}
      />
      <span className="w-row-actions">
        {onRephrase && !empty && (
          <button type="button" className="w-btn w-btn-quiet w-btn-sm" onClick={onRephrase}>Rephrase</button>
        )}
        <button type="button" className="w-icon w-danger" aria-label="Delete sentence" onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      </span>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Preview                                                            */
/* ------------------------------------------------------------------ */

function PreviewPane({ content, sources, citationStyle }: { content: TipTapDoc; sources: Source[]; citationStyle: CitationStyle }) {
  return (
    <div className="w-desk">
      <section className="w-page w-prose w-preview">
        <div dangerouslySetInnerHTML={{ __html: docToHtml(content, sources, citationStyle) + referencesHtmlFor(content, sources, citationStyle) }} />
      </section>
    </div>
  )
}
