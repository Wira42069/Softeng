import { useEffect, useRef } from 'react'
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
import { GripVertical, Trash2 } from 'lucide-react'
import { docToHtml, getParagraphWorkspaces } from '../lib/document'
import { applySectionSentences } from '../lib/shared/structure'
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
}

export default function EditorPanel(props: EditorPanelProps) {
  const {
    activeSentenceId,
    content,
    focusMode,
    mode,
    sources,
    citationStyle,
    onContentChange,
    onSentenceSelect,
    onFocusModeToggle,
    onOpenSource,
  } = props

  if (mode === 'editing') {
    return (
      <SentenceEditor
        activeSentenceId={activeSentenceId}
        content={content}
        onContentChange={onContentChange}
        onSentenceSelect={onSentenceSelect}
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
/* Sentence Editor                                                   */
/* ------------------------------------------------------------------ */

function SentenceEditor({
  activeSentenceId,
  content,
  onContentChange,
  onSentenceSelect,
}: {
  activeSentenceId: string | null
  content: TipTapDoc
  onContentChange: (content: TipTapDoc) => void
  onSentenceSelect: (sentence: SentenceItem | null) => void
}) {
  const paragraphs = getParagraphWorkspaces(content)

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  // A section's sentences go back into the paragraphs they came from, in the order shown. A citation
  // travels inside its sentence as [@key], so editing, moving or deleting a sentence never loses one.
  function updateSection(section: ParagraphWorkspaceItem, ordered: SentenceItem[]) {
    onContentChange(applySectionSentences(content, section, ordered))
  }

  function handleDragEnd(event: DragEndEvent, section: ParagraphWorkspaceItem) {
    const activeId = String(event.active.id)
    const overId = event.over?.id ? String(event.over.id) : null
    if (!overId || activeId === overId) return

    const oldIndex = section.sentences.findIndex(s => s.id === activeId)
    const newIndex = section.sentences.findIndex(s => s.id === overId)
    if (oldIndex === -1 || newIndex === -1) return

    updateSection(
      section,
      arrayMove(section.sentences, oldIndex, newIndex).map((sentence, index) => ({ ...sentence, sentenceIndex: index })),
    )
  }

  function updateSentence(section: ParagraphWorkspaceItem, sentenceId: string, text: string) {
    updateSection(section, section.sentences.map(sentence => (sentence.id === sentenceId ? { ...sentence, text } : sentence)))
  }

  function deleteSentence(section: ParagraphWorkspaceItem, sentenceId: string) {
    // Deleting the last sentence empties the section's paragraph; its heading stays.
    updateSection(
      section,
      section.sentences.filter(s => s.id !== sentenceId).map((s, index) => ({ ...s, sentenceIndex: index })),
    )
    if (activeSentenceId === sentenceId) onSentenceSelect(null)
  }

  if (!paragraphs.length) {
    return (
      <section className="workspace-panel sentence-empty">
        Add a few sentences in Production
        mode, then return here to
        refine them.
      </section>
    )
  }

  return (
    <section className="workspace-panel sentence-stage">
      <p className="muted-copy inline-muted sentence-hint">
        A citation shows here as [@key]. Keep it in the sentence it supports and it stays a citation.
      </p>
      {paragraphs.map(p => (
        <article
          key={p.id}
          className="sentence-paragraph-group"
        >
          <header className="sentence-paragraph-header">
            <span className="paragraph-index">
              {p.level === 0
                ? 'Opening'
                : p.level === 1
                  ? 'Chapter'
                  : 'Subchapter'}
            </span>

            <h3>{p.level === 0 ? 'Text before the first heading' : p.title}</h3>
          </header>

          {!p.sentences.length ? (
            <p className="muted-copy inline-muted">
              No sentences in this
              paragraph yet.
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={
                closestCenter
              }
              onDragEnd={event => handleDragEnd(event, p)}
            >
              <SortableContext
                items={p.sentences.map(
                  s => s.id,
                )}
                strategy={
                  verticalListSortingStrategy
                }
              >
                {p.sentences.map(
                  sentence => (
                    <SortableSentence
                      key={sentence.id}
                      sentence={
                        sentence
                      }
                      active={
                        sentence.id ===
                        activeSentenceId
                      }
                      onChange={text => updateSentence(p, sentence.id, text)}
                      onDelete={() => deleteSentence(p, sentence.id)}
                      onSelect={
                        onSentenceSelect
                      }
                    />
                  ),
                )}
              </SortableContext>
            </DndContext>
          )}
        </article>
      ))}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Sortable Sentence – fixed sizing                                  */
/* ------------------------------------------------------------------ */

function SortableSentence({
  sentence,
  active,
  onChange,
  onDelete,
  onSelect,
}: {
  sentence: SentenceItem
  active: boolean
  onChange: (text: string) => void
  onDelete: () => void
  onSelect: (s: SentenceItem | null) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: sentence.id })
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`
    }
  }, [sentence.text])

  return (
    <article
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={`sentence-block ${active ? 'is-active' : ''}`}
      onClick={() => onSelect(sentence)}
    >
      <button
        {...attributes}
        {...listeners}
        className="icon-button drag-handle"
        aria-label="Drag to reorder"
      >
        <GripVertical size={16} />
      </button>

      <textarea
        ref={textareaRef}
        value={sentence.text}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        rows={1}
        className="sentence-textarea"
      />

      <button
        className="icon-button danger-button"
        onClick={onDelete}
        aria-label="Delete sentence"
      >
        <Trash2 size={15} />
      </button>
    </article>
  )
}

/* ------------------------------------------------------------------ */
/* Preview                                                           */
/* ------------------------------------------------------------------ */

function PreviewPane({
  content,
  sources,
  citationStyle,
}: {
  content: TipTapDoc
  sources: Source[]
  citationStyle: CitationStyle
}) {
  return (
    <section className="workspace-panel preview-pane">
      <div
        dangerouslySetInnerHTML={{
          __html: docToHtml(content, sources, citationStyle) + referencesHtmlFor(content, sources, citationStyle),
        }}
      />
    </section>
  )
}