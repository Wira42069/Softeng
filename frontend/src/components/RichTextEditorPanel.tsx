import { useEffect, useState, type ReactNode } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import { TextStyle } from '@tiptap/extension-text-style'
import FontFamily from '@tiptap/extension-font-family'
import Color from '@tiptap/extension-color'
import Placeholder from '@tiptap/extension-placeholder'
import { Bold, Italic, Code, AlignLeft, AlignCenter, AlignRight, Heading1, Heading2, Heading3, List, ListOrdered, Quote, Minus, Undo2, Redo2, Palette, Type, Maximize2, Minimize2, BookMarked, Trash2 } from 'lucide-react'
import type { TipTapDoc } from '../types'
import type { CitationStyle, Source } from '../lib/citations'
import { markdownToBlocks, parseInline } from '../lib/shared/convert'
import { CitationNode, citationLabel, setCitationContext } from './CitationNode'

interface RichTextEditorPanelProps {
  content: TipTapDoc
  focusMode?: boolean
  sources?: Source[]
  citationStyle?: CitationStyle
  onContentChange: (content: TipTapDoc) => void
  onFocusModeToggle?: () => void
  /** Called when a citation's "Show source" is pressed. */
  onOpenSource?: (citeKey: string) => void
}

// The citation under the cursor, when one is selected.
interface SelectedCitation {
  pos: number
  citeKey: string
  locator: string
}

export default function RichTextEditorPanel({
  content,
  focusMode = false,
  sources = [],
  citationStyle = 'apa',
  onContentChange,
  onFocusModeToggle,
  onOpenSource,
}: RichTextEditorPanelProps) {
  const [citation, setCitation] = useState<SelectedCitation | null>(null)
  const [locatorDraft, setLocatorDraft] = useState('')

  const editor = useEditor({
    extensions: [
      StarterKit,
      CitationNode,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      FontFamily,
      Color,
      Placeholder.configure({ placeholder: 'Start writing or type a heading...' }),
    ],
    content,
    onUpdate: ({ editor }) => {
      onContentChange(editor.getJSON() as TipTapDoc)
    },
    onSelectionUpdate: ({ editor }) => announceSelection(editor),
  })

  // Citations are drawn from the source list in the chosen style.
  useEffect(() => {
    setCitationContext(sources, citationStyle, content)
  }, [sources, citationStyle, content])

  // Tells the Assistant what is selected (or, with nothing selected, the paragraph the cursor is in).
  // A citation travels as its [@key] token, so the assistant sees what each sentence cites.
  function announceSelection(ed: NonNullable<typeof editor>) {
    const { state } = ed
    const { from, to, empty } = state.selection
    const leaf = (node: { type: { name: string }; attrs: Record<string, unknown> }) =>
      node.type.name === 'citation' ? `[@${String(node.attrs.citeKey)}${node.attrs.locator ? `, ${String(node.attrs.locator)}` : ''}]` : ''
    const selection = empty ? '' : state.doc.textBetween(from, to, '\n\n', leaf)
    const parent = state.selection.$from.parent
    const paragraph = parent.textBetween(0, parent.content.size, ' ', leaf)
    window.dispatchEvent(new CustomEvent('flowdraft:selection', { detail: { selection, paragraph } }))

    const node = (state.selection as unknown as { node?: { type: { name: string }; attrs: Record<string, unknown> } }).node
    if (node && node.type.name === 'citation') {
      const locator = typeof node.attrs.locator === 'string' ? node.attrs.locator : ''
      setCitation({ pos: from, citeKey: String(node.attrs.citeKey ?? ''), locator })
      setLocatorDraft(locator)
    } else {
      setCitation(null)
    }
  }

  function commitLocator() {
    if (!editor || !citation) return
    const next = locatorDraft.trim()
    if (next === citation.locator) return
    editor
      .chain()
      .command(({ tr }) => {
        tr.setNodeMarkup(citation.pos, undefined, { citeKey: citation.citeKey, locator: next || null })
        return true
      })
      .setNodeSelection(citation.pos)
      .run()
  }

  useEffect(() => {
    if (editor) {
      const currentJson = editor.getJSON()
      if (JSON.stringify(currentJson) !== JSON.stringify(content)) {
        editor.commands.setContent(content, { emitUpdate: false })
      }
    }
  }, [content, editor])

  // The Sources panel asks to insert an in-text citation at the cursor by dispatching
  // a "flowdraft:insert-text" window event with the text as `detail`.
  useEffect(() => {
    if (!editor) return
    function handleInsert(event: Event) {
      const text = (event as CustomEvent<string>).detail
      if (typeof text === 'string' && text) {
        editor?.chain().focus().insertContent(text).run()
      }
    }
    // A real citation, from the Sources panel's Cite button.
    function handleCitation(event: Event) {
      const detail = (event as CustomEvent<{ citeKey: string; locator?: string }>).detail
      if (!detail?.citeKey) return
      editor?.chain().focus().insertContent({ type: 'citation', attrs: { citeKey: detail.citeKey, locator: detail.locator?.trim() || null } }).run()
    }
    // Text from the Assistant. [@key] tokens for sources the person has become citations; any other
    // token stays as the text it was. An inline reply replaces the selection; blocks go in at the cursor.
    function handleAiText(event: Event) {
      const detail = (event as CustomEvent<{ text: string; inline: boolean }>).detail
      if (!detail?.text) return
      const known = new Set(sources.map((s) => s.citeKey).filter(Boolean))
      const isKnown = (key: string) => known.has(key)
      const nodes = detail.inline ? parseInline(detail.text, { isKnownKey: isKnown }) : markdownToBlocks(detail.text, isKnown)
      editor?.chain().focus().insertContent(nodes as never).run()
    }
    // The Sections tab asks to scroll to a heading (by its position among the document's blocks).
    function handleGoto(event: Event) {
      const blockIndex = (event as CustomEvent<{ blockIndex: number }>).detail?.blockIndex
      if (typeof blockIndex !== 'number' || !editor) return
      editor.state.doc.forEach((_node, offset, index) => {
        if (index !== blockIndex) return
        editor.chain().setTextSelection(offset + 1).run()
        const dom = editor.view.nodeDOM(offset)
        if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    window.addEventListener('flowdraft:goto-heading', handleGoto)
    window.addEventListener('flowdraft:insert-text', handleInsert)
    window.addEventListener('flowdraft:insert-citation', handleCitation)
    window.addEventListener('flowdraft:apply-ai-text', handleAiText)
    return () => {
      window.removeEventListener('flowdraft:goto-heading', handleGoto)
      window.removeEventListener('flowdraft:insert-text', handleInsert)
      window.removeEventListener('flowdraft:insert-citation', handleCitation)
      window.removeEventListener('flowdraft:apply-ai-text', handleAiText)
    }
  }, [editor, sources])

  if (!editor) return null

  const casualFont = 'Comic Sans MS, Comic Sans'
  const casualFontActive = editor.isActive('textStyle', { fontFamily: casualFont })
  const run = () => editor.chain().focus()

  // One button of the format bar. mousedown is held back so the editor keeps its selection.
  const fmt = (label: string, icon: ReactNode, onClick: () => void, active = false, disabled = false) => (
    <button
      type="button"
      className={`w-fmt${active ? ' is-active' : ''}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  )

  return (
    <section className={`w-write${focusMode ? ' is-focus' : ''}`}>
      <div className="w-format" role="toolbar" aria-label="Formatting">
        {fmt('Bold', <Bold size={15} />, () => run().toggleBold().run(), editor.isActive('bold'))}
        {fmt('Italic', <Italic size={15} />, () => run().toggleItalic().run(), editor.isActive('italic'))}
        {fmt('Inline code', <Code size={15} />, () => run().toggleCode().run(), editor.isActive('code'))}
        <span className="w-fmt-gap" />
        {fmt('Heading 1', <Heading1 size={15} />, () => run().toggleHeading({ level: 1 }).run(), editor.isActive('heading', { level: 1 }))}
        {fmt('Heading 2', <Heading2 size={15} />, () => run().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 }))}
        {fmt('Heading 3', <Heading3 size={15} />, () => run().toggleHeading({ level: 3 }).run(), editor.isActive('heading', { level: 3 }))}
        <span className="w-fmt-gap" />
        {fmt('Bulleted list', <List size={15} />, () => run().toggleBulletList().run(), editor.isActive('bulletList'))}
        {fmt('Numbered list', <ListOrdered size={15} />, () => run().toggleOrderedList().run(), editor.isActive('orderedList'))}
        {fmt('Quote', <Quote size={15} />, () => run().toggleBlockquote().run(), editor.isActive('blockquote'))}
        {fmt('Divider', <Minus size={15} />, () => run().setHorizontalRule().run())}
        <span className="w-fmt-gap" />
        {fmt('Align left', <AlignLeft size={15} />, () => run().setTextAlign('left').run(), editor.isActive({ textAlign: 'left' }))}
        {fmt('Align center', <AlignCenter size={15} />, () => run().setTextAlign('center').run(), editor.isActive({ textAlign: 'center' }))}
        {fmt('Align right', <AlignRight size={15} />, () => run().setTextAlign('right').run(), editor.isActive({ textAlign: 'right' }))}
        <span className="w-fmt-gap" />
        {fmt('Casual font', <Type size={15} />, () => (casualFontActive ? run().unsetFontFamily().run() : run().setFontFamily(casualFont).run()), casualFontActive)}
        {fmt('Accent colour', <Palette size={15} color="#2f5a3d" />, () => run().setColor('#2f5a3d').run())}
        {fmt('Reset colour', <Palette size={15} />, () => run().unsetColor().run())}
        <span className="w-fmt-spacer" />
        {fmt('Undo', <Undo2 size={15} />, () => run().undo().run(), false, !editor.can().undo())}
        {fmt('Redo', <Redo2 size={15} />, () => run().redo().run(), false, !editor.can().redo())}
        {onFocusModeToggle && fmt(focusMode ? 'Leave focus mode' : 'Focus mode', focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />, onFocusModeToggle, focusMode)}
      </div>

      {citation && (
        <div className="w-inspector" role="group" aria-label="Citation details">
          <span className="w-inspector-label">
            <BookMarked size={14} /> {citationLabel(citation.citeKey, citation.locator).text}
          </span>
          <label className="w-inspector-field">
            Page or section
            <input
              value={locatorDraft}
              placeholder="p. 7, §3.2, Eq. 4"
              maxLength={60}
              onChange={(event) => setLocatorDraft(event.target.value)}
              onBlur={commitLocator}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitLocator()
                }
              }}
            />
          </label>
          {onOpenSource && (
            <button type="button" className="w-btn w-btn-sm" onClick={() => onOpenSource(citation.citeKey)}>
              Show source
            </button>
          )}
          <button type="button" className="w-btn w-btn-sm" onClick={() => editor.chain().focus().deleteSelection().run()}>
            <Trash2 size={13} /> Remove
          </button>
        </div>
      )}

      <div
        className="w-desk"
        onMouseDown={(event) => {
          // A click on the desk beside the page puts the cursor at the end of the text.
          if (event.target === event.currentTarget) {
            event.preventDefault()
            editor.chain().focus('end').run()
          }
        }}
      >
        <div className="w-page w-prose">
          <EditorContent editor={editor} />
        </div>
      </div>
    </section>
  )
}
