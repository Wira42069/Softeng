import { useState, type ReactNode } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronLeft, FilePlus2, GripVertical, Lock, Plus, Sparkles, Trash2 } from 'lucide-react'
import type { EditorMode, OutlineItem, SentenceItem } from '../types'

type SideTab = 'variations' | 'chapters' | 'sections'

interface SidebarProps {
  activeSentence: SentenceItem | null
  collapsed: boolean
  mode: EditorMode
  outlineItems: OutlineItem[]
  variations: string[]
  aiLocked: boolean // true on the Free plan: the AI button asks the user to upgrade
  sidebarWidth: number
  /** The chapters of the open project, when the draft is a chapter of one. */
  projectSlot?: ReactNode
  /** What the headings of the open draft are called. */
  outlineTitle?: string
  onSidebarWidthChange: (width: number) => void
  onAddOutline: (level: number, afterBlockIndex?: number) => void
  onDeleteOutline: (blockIndex: number) => void
  onCollapseChange: (collapsed: boolean) => void
  onCreateDraft: () => void
  onMoveOutline: (fromBlockIndex: number, toBlockIndex: number) => void
  onRenameOutline: (blockIndex: number, title: string) => void
  onGotoHeading: (blockIndex: number) => void
  onUseVariation: (newText: string) => void
  onVariationChange: (index: number, text: string) => void
  onAddVariation: () => void
  onDeleteVariation: (index: number) => void
  onGenerateSingleVariation: () => void
}

// One sidebar, one body at a time: Chapters, Sections and (in Refine) Variations are tabs, so they
// never compete for the same column.
export default function Sidebar(props: SidebarProps) {
  const {
    activeSentence,
    collapsed,
    mode,
    outlineItems,
    variations,
    aiLocked,
    sidebarWidth,
    projectSlot,
    outlineTitle = 'Sections',
    onSidebarWidthChange,
    onCollapseChange,
    onCreateDraft,
  } = props

  const tabs: { id: SideTab; label: string; count?: number }[] = []
  if (mode === 'editing') tabs.push({ id: 'variations', label: 'Variations', count: variations.length || undefined })
  if (projectSlot) tabs.push({ id: 'chapters', label: 'Chapters' })
  tabs.push({ id: 'sections', label: outlineTitle, count: outlineItems.length || undefined })

  // null until the writer picks a tab, so the default follows the chapters arriving after first paint.
  const [tab, setTab] = useState<SideTab | null>(null)
  const sentenceId = activeSentence?.id ?? null
  const [seen, setSeen] = useState({ mode, sentenceId })
  // Entering Refine, or picking a sentence there, brings up Variations; leaving Refine drops it.
  if (seen.mode !== mode || seen.sentenceId !== sentenceId) {
    setSeen({ mode, sentenceId })
    if (mode === 'editing' && (seen.mode !== 'editing' || (sentenceId && seen.sentenceId !== sentenceId))) setTab('variations')
    else if (mode !== 'editing' && seen.mode === 'editing') setTab(null)
  }
  const current = tab && tabs.some((t) => t.id === tab) ? tab : tabs[0].id

  function startResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = sidebarWidth
    const onMove = (move: MouseEvent) => onSidebarWidthChange(Math.max(240, Math.min(startWidth + (move.clientX - startX), 520)))
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  return (
    <aside className={`w-side${collapsed ? ' is-collapsed' : ''}`} style={collapsed ? undefined : { width: sidebarWidth, minWidth: sidebarWidth }}>
      <header className="w-side-head">
        <span className="w-brand">FlowDraft</span>
        <button className="w-icon" type="button" aria-label="New draft" title="New draft" onClick={onCreateDraft}>
          <FilePlus2 size={16} />
        </button>
        <button className="w-icon" type="button" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={() => onCollapseChange(true)}>
          <ChevronLeft size={16} />
        </button>
      </header>

      {tabs.length > 1 ? (
        <div className="w-side-tabs" role="tablist" aria-label="Sidebar">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={current === t.id}
              className={`w-side-tab${current === t.id ? ' is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.count !== undefined && <span className="w-side-count">{t.count}</span>}
            </button>
          ))}
        </div>
      ) : (
        <div className="w-side-title">{tabs[0].label}</div>
      )}

      <div className="w-side-body" role="tabpanel">
        {current === 'variations' && (
          <VariationsTab
            activeSentence={activeSentence}
            variations={variations}
            aiLocked={aiLocked}
            onUseVariation={props.onUseVariation}
            onVariationChange={props.onVariationChange}
            onAddVariation={props.onAddVariation}
            onDeleteVariation={props.onDeleteVariation}
            onGenerateSingleVariation={props.onGenerateSingleVariation}
          />
        )}
        {current === 'chapters' && projectSlot}
        {current === 'sections' && (
          <SectionsTab
            title={outlineTitle}
            items={outlineItems}
            onAdd={props.onAddOutline}
            onMove={props.onMoveOutline}
            onRename={props.onRenameOutline}
            onDelete={props.onDeleteOutline}
            onGoto={props.onGotoHeading}
          />
        )}
      </div>

      {!collapsed && <div className="w-side-resizer" onMouseDown={startResize} />}
    </aside>
  )
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

function SectionsTab({
  title,
  items,
  onAdd,
  onMove,
  onRename,
  onDelete,
  onGoto,
}: {
  title: string
  items: OutlineItem[]
  onAdd: (level: number, afterBlockIndex?: number) => void
  onMove: (from: number, to: number) => void
  onRename: (blockIndex: number, title: string) => void
  onDelete: (blockIndex: number) => void
  onGoto: (blockIndex: number) => void
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const selected = items.find((item) => item.id === activeId) ?? null

  function handleDragEnd(event: DragEndEvent) {
    const from = items.find((item) => item.id === String(event.active.id))
    const to = event.over ? items.find((item) => item.id === String(event.over?.id)) : undefined
    if (from && to && from.id !== to.id) onMove(from.blockIndex, to.blockIndex)
  }

  return (
    <div className="w-sections">
      <div className="w-add-row">
        <span className="w-label">Add {title.toLowerCase()}</span>
        {[1, 2, 3].map((level) => (
          <button key={level} type="button" className="w-btn w-btn-sm" title={`Add a level ${level} heading after the selected one`} onClick={() => onAdd(level, selected?.blockIndex)}>
            <Plus size={12} /> H{level}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <p className="w-muted">No headings yet. Add one here, or type a heading in the Write view.</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
            <ul className="w-outline">
              {items.map((item) => (
                <OutlineRow
                  key={item.id}
                  item={item}
                  active={item.id === activeId}
                  confirming={item.id === confirmId}
                  onSelect={() => {
                    setActiveId(item.id)
                    onGoto(item.blockIndex)
                  }}
                  onRename={onRename}
                  onAskDelete={() => setConfirmId(item.id)}
                  onCancelDelete={() => setConfirmId(null)}
                  onDelete={() => {
                    setConfirmId(null)
                    onDelete(item.blockIndex)
                  }}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </div>
  )
}

function OutlineRow({
  item,
  active,
  confirming,
  onSelect,
  onRename,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  item: OutlineItem
  active: boolean
  confirming: boolean
  onSelect: () => void
  onRename: (blockIndex: number, title: string) => void
  onAskDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: item.id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`w-outline-row level-${Math.min(item.level, 3)}${active ? ' is-active' : ''}`}
    >
      <button type="button" className="w-handle" aria-label="Move section" {...attributes} {...listeners}>
        <GripVertical size={13} />
      </button>
      {confirming ? (
        <span className="w-confirm">
          Delete this section and what is under it?
          <button type="button" className="w-btn w-btn-sm w-btn-danger" onClick={onDelete}>Delete</button>
          <button type="button" className="w-btn w-btn-sm" onClick={onCancelDelete}>Keep</button>
        </span>
      ) : (
        <>
          <input
            className="w-outline-input"
            aria-label="Section name"
            value={item.title}
            placeholder="Untitled section"
            onFocus={onSelect}
            onClick={onSelect}
            onChange={(event) => onRename(item.blockIndex, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          <button type="button" className="w-icon w-danger" aria-label="Delete section" onClick={onAskDelete}>
            <Trash2 size={13} />
          </button>
        </>
      )}
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* Variations                                                          */
/* ------------------------------------------------------------------ */

function VariationsTab({
  activeSentence,
  variations,
  aiLocked,
  onUseVariation,
  onVariationChange,
  onAddVariation,
  onDeleteVariation,
  onGenerateSingleVariation,
}: {
  activeSentence: SentenceItem | null
  variations: string[]
  aiLocked: boolean
  onUseVariation: (newText: string) => void
  onVariationChange: (index: number, text: string) => void
  onAddVariation: () => void
  onDeleteVariation: (index: number) => void
  onGenerateSingleVariation: () => void
}) {
  return (
    <div className="w-variations">
      <div className="w-selected">
        <span className="w-label">Selected sentence</span>
        <p className={activeSentence?.text.trim() ? '' : 'w-muted'}>
          {activeSentence ? activeSentence.text.trim() || 'Empty. It is removed when you select another sentence.' : 'Select a sentence in the editor to work on it here.'}
        </p>
      </div>

      <div className="w-add-row">
        <button type="button" className="w-btn w-btn-sm" disabled={!activeSentence} onClick={onAddVariation}>
          <Plus size={12} /> Manual
        </button>
        {/* On the Free plan the button stays clickable so it can show the upgrade prompt. */}
        <button
          type="button"
          className="w-btn w-btn-solid w-btn-sm"
          disabled={!aiLocked && !activeSentence}
          title={aiLocked ? 'The hosted model is part of the Pro plan' : undefined}
          onClick={onGenerateSingleVariation}
        >
          {aiLocked ? <Lock size={12} /> : <Sparkles size={12} />} {aiLocked ? 'AI variations (Pro)' : 'AI variations'}
        </button>
      </div>

      {variations.map((variation, index) => (
        <article key={index} className="w-card w-variation">
          <textarea rows={3} value={variation} aria-label={`Variation ${index + 1}`} onChange={(event) => onVariationChange(index, event.target.value)} />
          <div className="w-variation-actions">
            <button type="button" className="w-btn w-btn-solid w-btn-sm" disabled={!variation.trim()} onClick={() => onUseVariation(variation)}>
              Replace sentence
            </button>
            <button type="button" className="w-btn w-btn-quiet w-btn-sm" onClick={() => onDeleteVariation(index)}>
              Delete
            </button>
          </div>
        </article>
      ))}
    </div>
  )
}
