import { useEffect, useState, type ReactNode } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, ChevronLeft, FilePlus2, GripVertical, Lock, Plus, Sparkles, Trash2 } from 'lucide-react'
import type { EditorMode, OutlineItem, SentenceItem } from '../types'

interface SidebarProps {
  activeSentence: SentenceItem | null
  activeParagraphId: string | null       
  collapsed: boolean
  mode: EditorMode
  outlineItems: OutlineItem[]
  variations: string[]
  aiLocked: boolean // true on the Free plan: the AI button asks the user to upgrade
  sidebarWidth: number
  /** The chapters of the open project, when the draft is a chapter of one. */
  projectSlot?: ReactNode
  /** What the headings of the open draft are called; "Chapters" unless the draft is inside a project. */
  outlineTitle?: string
  onSidebarWidthChange: (width: number) => void
  onAddOutline: (level: number, afterBlockIndex?: number) => void
  onDeleteOutline: (blockIndex: number) => void
  onCollapseChange: (collapsed: boolean) => void
  onCreateDraft: () => void
  onMoveOutline: (fromBlockIndex: number, toBlockIndex: number) => void
  onRenameOutline: (blockIndex: number, title: string) => void
  onUseVariation: (newText: string) => void   
  onVariationChange: (index: number, text: string) => void
  onAddVariation: () => void
  onDeleteVariation: (index: number) => void
  onGenerateSingleVariation: () => void
}

export default function Sidebar({
  activeSentence,
  activeParagraphId,
  collapsed,
  mode,
  outlineItems,
  variations,
  aiLocked,
  sidebarWidth,
  projectSlot,
  outlineTitle = 'Chapters',
  onSidebarWidthChange,
  onAddOutline,
  onDeleteOutline,
  onCollapseChange,
  onCreateDraft,
  onGenerateSingleVariation,
  onMoveOutline,
  onRenameOutline,
  onUseVariation,
  onVariationChange,
  onAddVariation,
  onDeleteVariation,
}: SidebarProps) {

  function startResize(
    event: React.MouseEvent<HTMLDivElement>
  ) {
    event.preventDefault()

    const startX = event.clientX
    const startWidth = sidebarWidth

    function onMouseMove(
      moveEvent: MouseEvent
    ) {
      const nextWidth =
        startWidth +
        (moveEvent.clientX - startX)

      onSidebarWidthChange(
        Math.max(
          240,
          Math.min(nextWidth, 700)
        )
      )
    }

    function onMouseUp() {
      document.removeEventListener(
        'mousemove',
        onMouseMove
      )

      document.removeEventListener(
        'mouseup',
        onMouseUp
      )
    }

    document.addEventListener(
      'mousemove',
      onMouseMove
    )

    document.addEventListener(
      'mouseup',
      onMouseUp
    )
  }
  return (
    <aside
      className={`sidebar ${
        collapsed ? 'is-collapsed' : ''
      }`}
      style={
        collapsed
          ? undefined
          : {
              width: `${sidebarWidth}px`,
              minWidth: `${sidebarWidth}px`,
            }
      }
    >
      <header className="sidebar-header">
        <div className="sidebar-brand">
          <span className="sidebar-logo">📝</span>
          {!collapsed && <span>FlowDraft</span>}
        </div>
        <button
          className="icon-button"
          type="button"
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          onClick={() => onCollapseChange(true)}
        >
          <ChevronLeft size={16} />
        </button>
      </header>

      {!collapsed && (
        mode === 'editing' ? (
          <>
            {projectSlot}
            <EditingAssistant
              activeSentence={activeSentence}
              activeParagraphId={activeParagraphId}
              variations={variations}
              aiLocked={aiLocked}
              onUseVariation={onUseVariation}
              onVariationChange={onVariationChange}
              onAddVariation={onAddVariation}
              onDeleteVariation={onDeleteVariation}
              onGenerateSingleVariation={onGenerateSingleVariation}
            />
          </>
        ) : (
          <>
            {projectSlot}
            <section className="sidebar-section sidebar-project-action">
              <button className="primary-action" type="button" onClick={onCreateDraft}>
                <FilePlus2 size={16} />
                New Draft
              </button>
            </section>
            <OutlineManager
              title={outlineTitle}
              outlineItems={outlineItems}
              onAddOutline={onAddOutline}
              onMoveOutline={onMoveOutline}
              onRenameOutline={onRenameOutline}
              onDeleteOutline={onDeleteOutline}
            />
          </>
        )
      )}
      {!collapsed && (
        <div
          className="sidebar-resizer"
          onMouseDown={startResize}
        />
      )}
    </aside>
  )
}

function OutlineManager({
  title,
  outlineItems,
  onAddOutline,
  onMoveOutline,
  onRenameOutline,
  onDeleteOutline,
}: {
  title: string
  outlineItems: OutlineItem[]
  onAddOutline: (level: number, afterBlockIndex?: number) => void
  onMoveOutline: (fromBlockIndex: number, toBlockIndex: number) => void
  onRenameOutline: (blockIndex: number, title: string) => void
  onDeleteOutline: (blockIndex: number) => void
}) {
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(outlineItems[0]?.id ?? null)
  const activeOutlineItem = outlineItems.find((item) => item.id === activeOutlineId)

  useEffect(() => {
    if (!outlineItems.some((item) => item.id === activeOutlineId)) {
      setActiveOutlineId(outlineItems[0]?.id ?? null)
    }
  }, [activeOutlineId, outlineItems])

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  function handleDragEnd(event: DragEndEvent) {
    const activeId = String(event.active.id)
    const overId = event.over ? String(event.over.id) : null
    if (!overId || activeId === overId) return
    const activeItem = outlineItems.find((item) => item.id === activeId)
    const overItem = outlineItems.find((item) => item.id === overId)
    if (!activeItem || !overItem) return
    onMoveOutline(activeItem.blockIndex, overItem.blockIndex)
  }

  return (
    <section className="sidebar-section outline-section">
      <div className="section-title-row">
        <h3>{title}</h3>
        <div className="outline-add-menu">
          <button
            className="outline-add-button"
            type="button"
            aria-expanded={addMenuOpen}
            aria-haspopup="menu"
            onClick={() => setAddMenuOpen((isOpen) => !isOpen)}
          >
            <Plus size={15} />
            Add
            <ChevronDown size={14} />
          </button>
          {addMenuOpen && (
            <div className="outline-add-popover" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onAddOutline(1, activeOutlineItem?.blockIndex)
                  setAddMenuOpen(false)
                }}
              >
                {title === 'Chapters' ? 'Chapter' : 'Section'}
              </button>
            </div>
          )}
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={outlineItems.map((item) => item.id)} strategy={verticalListSortingStrategy}>
          <div className="outline-list">
            {outlineItems.map((item) => (
              <SortableOutlineItem
                key={item.id}
                item={item}
                active={item.id === activeOutlineId}
                onSelect={() => setActiveOutlineId(item.id)}
                onRenameOutline={onRenameOutline}
                onDeleteOutline={onDeleteOutline}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </section>
  )
}

function SortableOutlineItem({
  item,
  active,
  onSelect,
  onRenameOutline,
  onDeleteOutline,
}: {
  item: OutlineItem
  active: boolean
  onSelect: () => void
  onRenameOutline: (blockIndex: number, title: string) => void
  onDeleteOutline: (blockIndex: number) => void
}) {
  const disabled = item.blockIndex < 0
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: item.id,
    disabled,
  })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div
      ref={setNodeRef}
      className={`outline-item level-${item.level} ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''}`}
      style={style}
      onClick={onSelect}
    >
      <button className="icon-button drag-handle" type="button" aria-label="Move outline item" disabled={disabled} {...attributes} {...listeners}>
        <GripVertical size={14} />
      </button>
      <textarea
        aria-label="Section name"
        disabled={disabled}
        rows={1}
        value={item.title}
        placeholder="Untitled Section"
        onFocus={onSelect}
        onChange={(event) => {
          onRenameOutline(item.blockIndex, event.target.value)
          event.target.style.height = 'auto'
          event.target.style.height = `${event.target.scrollHeight}px`
        }}
        ref={(el) => {
          if (el) {
            el.style.height = 'auto'
            el.style.height = `${el.scrollHeight}px`
          }
        }}
      />
      {!disabled && (
        <button 
          className="icon-button danger-button delete-outline-button" 
          type="button" 
          aria-label="Delete outline item" 
          onClick={() => onDeleteOutline(item.blockIndex)}
        >
          <Trash2 size={14} />
        </button>
      )}
    </div>
  )
}

function EditingAssistant({
  activeSentence,
  variations,
  aiLocked,
  onUseVariation,
  onVariationChange,
  onAddVariation,
  onDeleteVariation,
  onGenerateSingleVariation
}: {
  activeSentence: SentenceItem | null
  activeParagraphId: string | null
  variations: string[]
  aiLocked: boolean
  onUseVariation: (newText: string) => void
  onVariationChange: (index: number, text: string) => void
  onAddVariation: () => void
  onDeleteVariation: (index: number) => void
  onGenerateSingleVariation: () => void
}) {
  return (
    <section className="sidebar-section assistant-section">
      <h3>Selected Sentence</h3>
      <div className="selected-sentence">
        {activeSentence?.text || 'Select a highlighted sentence in the editor.'}
      </div>
      <button
        type="button"
        className='primary-action'
        onClick={onAddVariation}
      >
        Add Variation
      </button>

      {/* On the Free plan the button stays clickable (even with no sentence selected) so it can show the upgrade prompt. */}
      <button
        className="primary-action"
        type="button"
        disabled={!aiLocked && !activeSentence}
        title={aiLocked ? 'AI variations are part of the Pro plan' : undefined}
        onClick={onGenerateSingleVariation}
      >
        {aiLocked ? <Lock size={16} /> : <Sparkles size={16} />}
        {aiLocked ? 'AI Variations (Pro)' : 'Generate AI Variations'}
      </button>

      <div className="variation-list">
        {variations.map((variation, index) => (
          <article key={index} className="variation-card">

          <textarea
            rows={4}
            value={variation}
            onChange={(e) =>
              onVariationChange(index, e.target.value)
            }
          />

          <div className="variation-actions">

            <button
              type="button"
              onClick={() =>
                onUseVariation(variation)
              }
            >
              Replace Sentence
            </button>

            <button
              type="button"
              onClick={() =>
                onDeleteVariation(index)
              }
            >
              Delete
            </button>

          </div>

        </article>
        ))}
      </div>
    </section>
  )
}