import { useEffect, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import { TextStyle } from '@tiptap/extension-text-style'
import FontFamily from '@tiptap/extension-font-family'
import Color from '@tiptap/extension-color'
import Placeholder from '@tiptap/extension-placeholder'
import { Bold, Italic, AlignLeft, AlignCenter, AlignRight, Heading1, Heading2, Heading3, Palette, Type, Eye, EyeOff, BookMarked, Trash2 } from 'lucide-react'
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
    window.addEventListener('flowdraft:insert-text', handleInsert)
    window.addEventListener('flowdraft:insert-citation', handleCitation)
    window.addEventListener('flowdraft:apply-ai-text', handleAiText)
    return () => {
      window.removeEventListener('flowdraft:insert-text', handleInsert)
      window.removeEventListener('flowdraft:insert-citation', handleCitation)
      window.removeEventListener('flowdraft:apply-ai-text', handleAiText)
    }
  }, [editor, sources])

  if (!editor) return null

  const casualFont = 'Comic Sans MS, Comic Sans'
  const casualFontActive = editor.isActive('textStyle', { fontFamily: casualFont })

  return (
    <section className={`workspace-panel full-bleed-editor ${focusMode ? 'focus-mode' : ''}`}>
      <div className="editor-toolbar">
        <button
          className={`icon-button ${editor.isActive('bold') ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().toggleBold().run()}
          title="Bold"
        >
          <Bold size={15} />
        </button>
        <button
          className={`icon-button ${editor.isActive('italic') ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          title="Italic"
        >
          <Italic size={15} />
        </button>

        <div className="toolbar-divider" />

        <button
          className={`icon-button ${editor.isActive('heading', { level: 1 }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          title="Chapter (H1)"
        >
          <Heading1 size={15} />
        </button>
        <button
          className={`icon-button ${editor.isActive('heading', { level: 2 }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          title="Subchapter (H2)"
        >
          <Heading2 size={15} />
        </button>
        <button
          className={`icon-button ${editor.isActive('heading', { level: 3 }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          title="Section (H3)"
        >
          <Heading3 size={15} />
        </button>

        <div className="toolbar-divider" />

        <button
          className={`icon-button ${editor.isActive({ textAlign: 'left' }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().setTextAlign('left').run()}
          title="Align Left"
        >
          <AlignLeft size={15} />
        </button>
        <button
          className={`icon-button ${editor.isActive({ textAlign: 'center' }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().setTextAlign('center').run()}
          title="Align Center"
        >
          <AlignCenter size={15} />
        </button>
        <button
          className={`icon-button ${editor.isActive({ textAlign: 'right' }) ? 'is-active' : ''}`}
          onClick={() => editor.chain().focus().setTextAlign('right').run()}
          title="Align Right"
        >
          <AlignRight size={15} />
        </button>

        <div className="toolbar-divider" />

        <button
          className={`icon-button ${casualFontActive ? 'is-active' : ''}`}
          onClick={() => {
            const chain = editor.chain().focus()
            if (casualFontActive) {
              chain.unsetFontFamily().run()
            } else {
              chain.setFontFamily(casualFont).run()
            }
          }}
          title="Casual Font"
        >
          <Type size={15} />
        </button>
        <button
          className="icon-button"
          onClick={() => editor.chain().focus().setColor('#067044').run()}
          title="Brand Color"
        >
          <Palette size={15} color="#067044" />
        </button>
        <button
          className="icon-button"
          onClick={() => editor.chain().focus().setColor('#1f2421').run()}
          title="Reset Color"
        >
          <Palette size={15} />
        </button>

        <div className="toolbar-divider" />

        {onFocusModeToggle && (
          <button
            className={`icon-button ${focusMode ? 'is-active' : ''}`}
            onClick={onFocusModeToggle}
            title={focusMode ? 'Exit Focus Mode' : 'Focus Mode'}
          >
            {focusMode ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        )}
      </div>

      {citation && (
        <div className="citation-inspector" role="group" aria-label="Citation details">
          <span className="citation-inspector-label">
            <BookMarked size={14} /> {citationLabel(citation.citeKey, citation.locator).text}
          </span>
          <label className="citation-inspector-field">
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
            <button type="button" className="soft-button compact-button" onClick={() => onOpenSource(citation.citeKey)}>
              Show source
            </button>
          )}
          <button
            type="button"
            className="soft-button compact-button"
            onClick={() => editor.chain().focus().deleteSelection().run()}
          >
            <Trash2 size={13} /> Remove
          </button>
        </div>
      )}

      <div className="editor-surface">
        <EditorContent editor={editor} />
      </div>

      <style>{`
        .full-bleed-editor .ProseMirror {
          font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          font-size: 1rem;
          line-height: 1.6;
          color: #1f2421;
          min-height: 100%;
          padding: 2rem;
          outline: none;
        }
        .focus-mode .ProseMirror {
          max-width: 48rem;
          margin: 0 auto;
          box-shadow: none;
        }
        .ProseMirror h1 {
          font-size: 2rem;
          font-weight: 700;
          margin-top: 1.5rem;
          margin-bottom: 1rem;
        }
        .ProseMirror h2 {
          font-size: 1.5rem;
          font-weight: 600;
          margin-top: 1.25rem;
          margin-bottom: 0.75rem;
        }
        .ProseMirror h3 {
          font-size: 1.25rem;
          font-weight: 600;
          margin-top: 1rem;
          margin-bottom: 0.5rem;
        }
        .ProseMirror p {
          margin-bottom: 1rem;
        }
      `}</style>
    </section>
  )
}