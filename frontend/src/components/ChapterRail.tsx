import { useState, type FormEvent } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Pencil, Plus } from 'lucide-react'
import { WORKFLOW_STAGES } from '../lib/shared/types'
import type { DraftSummary, ProjectDetail, WorkflowStage } from '../types'

// The chapters of a multi-chapter project: open one, drag to reorder, add another, and set each
// one's label, word target and stage.

export interface ChapterPatch {
  chapterLabel?: string | null
  targetWords?: number | null
  stage?: WorkflowStage
}

interface ChapterRailProps {
  project: ProjectDetail
  activeId: string
  /** The open chapter's live word count, which is ahead of the saved one while typing. */
  liveWords: number
  busy: boolean
  onSelect: (chapterId: string) => void
  onReorder: (ids: string[]) => void
  onAdd: () => void
  onUpdate: (chapterId: string, patch: ChapterPatch) => Promise<void>
}

const STAGE_LABEL: Record<WorkflowStage, string> = {
  topic: 'Topic',
  outline: 'Outline',
  draft: 'Drafting',
  editing: 'Editing',
  reflection: 'Reflecting',
  export: 'Ready',
}

export default function ChapterRail({ project, activeId, liveWords, busy, onSelect, onReorder, onAdd, onUpdate }: ChapterRailProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const chapters = project.drafts
  const total = chapters.reduce((n, c) => n + (c.id === activeId ? liveWords : c.wordCount), 0)

  function handleDragEnd(event: DragEndEvent) {
    const from = chapters.findIndex((c) => c.id === String(event.active.id))
    const to = chapters.findIndex((c) => c.id === String(event.over?.id ?? ''))
    if (from < 0 || to < 0 || from === to) return
    onReorder(arrayMove(chapters, from, to).map((c) => c.id))
  }

  return (
    <section className="sidebar-section chapter-rail" aria-label="Project chapters">
      <div className="section-title-row">
        <h3 title={project.title}>{project.title}</h3>
        <button className="outline-add-button" type="button" disabled={busy} onClick={onAdd}>
          <Plus size={15} />
          Chapter
        </button>
      </div>
      <p className="chapter-rail-total">
        {chapters.length} chapter{chapters.length === 1 ? '' : 's'} · {total.toLocaleString('en-US')} words
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={chapters.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          <ol className="chapter-list">
            {chapters.map((chapter, index) => (
              <ChapterRow
                key={chapter.id}
                chapter={chapter}
                index={index}
                words={chapter.id === activeId ? liveWords : chapter.wordCount}
                active={chapter.id === activeId}
                editing={editingId === chapter.id}
                onSelect={() => onSelect(chapter.id)}
                onEdit={() => setEditingId(editingId === chapter.id ? null : chapter.id)}
                onUpdate={async (patch) => {
                  await onUpdate(chapter.id, patch)
                  setEditingId(null)
                }}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </section>
  )
}

function ChapterRow({
  chapter,
  index,
  words,
  active,
  editing,
  onSelect,
  onEdit,
  onUpdate,
}: {
  chapter: DraftSummary
  index: number
  words: number
  active: boolean
  editing: boolean
  onSelect: () => void
  onEdit: () => void
  onUpdate: (patch: ChapterPatch) => Promise<void>
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: chapter.id })
  const target = chapter.targetWords ?? null
  const progress = target ? Math.min(100, Math.round((words / target) * 100)) : null
  const label = chapter.chapterLabel?.trim() || `Chapter ${index + 1}`

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`chapter-row${active ? ' is-active' : ''}`}
    >
      <div className="chapter-row-main">
        <button className="icon-button drag-handle" type="button" aria-label={`Move ${label}`} {...attributes} {...listeners}>
          <GripVertical size={14} />
        </button>
        <button className="chapter-open" type="button" aria-current={active ? 'true' : undefined} onClick={onSelect}>
          <span className="chapter-label">{label}</span>
          <span className="chapter-title">{chapter.title}</span>
          <span className="chapter-meta">
            {words.toLocaleString('en-US')}
            {target ? ` / ${target.toLocaleString('en-US')}` : ''} words · {STAGE_LABEL[chapter.stage ?? 'draft']}
          </span>
          {progress !== null && (
            <span className="chapter-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} progress`}>
              <span style={{ width: `${progress}%` }} />
            </span>
          )}
        </button>
        <button className="icon-button" type="button" aria-label={`Edit ${label} details`} aria-expanded={editing} onClick={onEdit}>
          <Pencil size={13} />
        </button>
      </div>
      {editing && <ChapterForm chapter={chapter} label={label} onSave={onUpdate} />}
    </li>
  )
}

function ChapterForm({ chapter, label, onSave }: { chapter: DraftSummary; label: string; onSave: (patch: ChapterPatch) => Promise<void> }) {
  const [text, setText] = useState(chapter.chapterLabel ?? '')
  const [target, setTarget] = useState(chapter.targetWords ? String(chapter.targetWords) : '')
  const [stage, setStage] = useState<WorkflowStage>(chapter.stage ?? 'draft')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const words = target.trim() ? Number(target) : null
    if (words !== null && (!Number.isInteger(words) || words < 1 || words > 1_000_000)) {
      setError('Use a whole number of words, or leave it blank.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({ chapterLabel: text.trim() || null, targetWords: words, stage })
    } catch {
      setError('Could not save. Please try again.')
      setSaving(false)
    }
  }

  return (
    <form className="chapter-form" onSubmit={submit}>
      <label>
        Label
        <input value={text} maxLength={60} placeholder={label} onChange={(event) => setText(event.target.value)} />
      </label>
      <label>
        Word target
        <input value={target} inputMode="numeric" placeholder="e.g. 5000" onChange={(event) => setTarget(event.target.value)} />
      </label>
      <label>
        Stage
        <select value={stage} onChange={(event) => setStage(event.target.value as WorkflowStage)}>
          {WORKFLOW_STAGES.map((s) => (
            <option key={s} value={s}>
              {STAGE_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="mz-error" role="alert">{error}</p>}
      <button type="submit" className="soft-button compact-button" disabled={saving}>
        {saving ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}
