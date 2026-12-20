import { useEffect, useMemo, useState } from 'react'
import { Check, ClipboardCopy, Settings2, Sparkles, X } from 'lucide-react'
import { errorCode, errorMessage } from '../lib/me'
import { AI_ACTION_INFO, AI_ACTIONS } from '../lib/shared/types'
import type { AiAction, AiResult, ClaimCheck } from '../lib/shared/types'
import { effectiveProvider, providerLabel, runAssist, type AiSettings } from '../lib/aiProvider'
import type { Source } from '../lib/citations'
import { inTextCitation } from '../lib/citations'

// The writing assistant. Five tasks, each grounded in the sources the writer ticks. A reply can come
// from a connected model, or the writer can copy the prompt into any assistant and paste the reply
// back; either way it is checked the same way before anything is applied.

interface AiPanelProps {
  settings: AiSettings
  isPro: boolean
  sources: Source[]
  title: string
  topic?: string | null
  /** A sentence to start from when nothing is selected in the editor (Refine mode). */
  seedText: string
  /** The Write view is open, so a reply can be inserted into the document. */
  canInsert: boolean
  onApply: (text: string, action: AiAction, inline: boolean) => void
  onOpenSettings: () => void
  onUpgrade: (reason: string) => void
  onClose: () => void
}

const INLINE: Record<AiAction, boolean> = { variations: true, tighten: true, outline: false, draft_paragraph: false, check_claims: false }

const STATUS_LABEL: Record<ClaimCheck['status'], string> = {
  supported: 'Supported',
  needs_citation: 'Needs a citation',
  mismatch: 'Does not match',
}

export default function AiPanel({ settings, isPro, sources, title, topic, seedText, canInsert, onApply, onOpenSettings, onUpgrade, onClose }: AiPanelProps) {
  const [action, setAction] = useState<AiAction>('tighten')
  // Until the writer types here, the box follows the selection (or the sentence picked in Refine).
  const [typed, setTyped] = useState('')
  const [touched, setTouched] = useState(false)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<AiResult | null>(null)
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const [applied, setApplied] = useState<string | null>(null)
  const [editorText, setEditorText] = useState({ selection: '', paragraph: '' })

  const provider = effectiveProvider(settings, isPro)
  const keyed = useMemo(() => sources.filter((s) => s.citeKey), [sources])

  // What the editor has selected, or failing that the paragraph the cursor is in.
  useEffect(() => {
    function onSelection(event: Event) {
      const detail = (event as CustomEvent<{ selection: string; paragraph: string }>).detail
      if (detail) setEditorText(detail)
    }
    // A section's Tighten / Check claims / Rephrase in Refine opens the panel on that action with its text.
    function onSeed(event: Event) {
      const detail = (event as CustomEvent<{ action: AiAction; text: string }>).detail
      if (!detail) return
      setAction(detail.action)
      setTyped(detail.text)
      setTouched(true)
      setResult(null)
      setError('')
      setApplied(null)
    }
    window.addEventListener('flowdraft:selection', onSelection)
    window.addEventListener('flowdraft:assistant-seed', onSeed)
    return () => {
      window.removeEventListener('flowdraft:selection', onSelection)
      window.removeEventListener('flowdraft:assistant-seed', onSeed)
    }
  }, [])

  const text = touched ? typed : editorText.selection.trim() || seedText || editorText.paragraph.trim()

  function chooseAction(next: AiAction) {
    setAction(next)
    setResult(null)
    setError('')
    setReply('')
  }

  function toggle(key: string) {
    setTicked((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function run(options: { promptOnly?: boolean; reply?: string } = {}) {
    if (!text.trim()) {
      setError('Select some text in the editor, or type it here.')
      return
    }
    setBusy(true)
    setError('')
    setApplied(null)
    try {
      const out = await runAssist(
        { action, text, title, topic: topic ?? undefined, sources, citeKeys: [...ticked], ...options },
        settings,
        isPro,
      )
      setResult(out)
      if (options.reply !== undefined) setReply('')
    } catch (err) {
      if (errorCode(err) === 'PRO_REQUIRED') onUpgrade('The hosted model is part of the Pro plan. You can also use your own Claude or Gemini key, or the copy-prompt route, for free.')
      const hint = (err as { response?: { data?: { hint?: string } } }).response?.data?.hint
      setError(`${errorMessage(err, 'The assistant failed. Please try again.')}${hint ? ` ${hint}` : ''}`)
    } finally {
      setBusy(false)
    }
  }

  async function copyPrompt(prompt: Extract<AiResult, { mode: 'prompt' }>) {
    const combined = `${prompt.system}\n\n---\n\n${prompt.user}`
    try {
      await navigator.clipboard.writeText(combined)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Could not copy. Select the prompt and copy it by hand.')
    }
  }

  function apply(value: string) {
    onApply(value, action, INLINE[action])
    setApplied(value)
  }

  const needsSources = action === 'outline' || action === 'draft_paragraph'

  return (
    <aside className="mz-drawer ai-panel" aria-label="Writing assistant">
      <header className="mz-drawer-header">
        <h2>
          <Sparkles size={17} /> Assistant
        </h2>
        <button className="icon-button" type="button" aria-label="AI settings" title="Choose the model" onClick={onOpenSettings}>
          <Settings2 size={16} />
        </button>
        <button className="icon-button" type="button" aria-label="Close assistant" onClick={onClose}>
          <X size={16} />
        </button>
      </header>

      <div className="mz-drawer-body">
        <p className="mz-muted ai-provider-line">
          Running on: <strong>{providerLabel(provider)}</strong>
        </p>

        <div className="ai-actions" role="tablist" aria-label="Assistant actions">
          {AI_ACTIONS.map((a) => (
            <button
              key={a}
              type="button"
              role="tab"
              aria-selected={a === action}
              className={`ai-action${a === action ? ' is-active' : ''}`}
              onClick={() => chooseAction(a)}
            >
              {AI_ACTION_INFO[a].label}
            </button>
          ))}
        </div>
        <p className="mz-muted">{AI_ACTION_INFO[action].describes}</p>

        <label htmlFor="ai-input">{AI_ACTION_INFO[action].input}</label>
        <textarea
          id="ai-input"
          rows={5}
          value={text}
          maxLength={12000}
          placeholder="Select text in the editor and it appears here."
          onChange={(event) => {
            setTyped(event.target.value)
            setTouched(true)
          }}
        />
        {touched && (
          <button type="button" className="mz-secondary" onClick={() => setTouched(false)}>
            Use the editor selection again
          </button>
        )}

        <fieldset className="ai-sources">
          <legend>
            Ground it in{needsSources ? '' : ' (optional)'}
          </legend>
          {keyed.length === 0 ? (
            <p className="mz-muted">Add sources first. The assistant cites only the sources you give it.</p>
          ) : (
            <ul>
              {keyed.map((s) => (
                <li key={s.id}>
                  <label>
                    <input type="checkbox" checked={ticked.has(s.citeKey as string)} onChange={() => toggle(s.citeKey as string)} />
                    <span>
                      <strong>{inTextCitation(s, 'apa')}</strong> {s.title || 'Untitled'}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {action === 'check_claims' && ticked.size === 0 && <p className="mz-muted">With none ticked, the claims are checked against the sources the text already cites.</p>}
        </fieldset>

        <div className="ai-run-row">
          <button type="button" className="mz-primary" disabled={busy} onClick={() => void run()}>
            <Sparkles size={14} /> {busy ? 'Working…' : provider === 'none' ? 'Get the prompt' : 'Run'}
          </button>
          {provider !== 'none' && (
            <button type="button" className="mz-secondary" disabled={busy} onClick={() => void run({ promptOnly: true })}>
              <ClipboardCopy size={14} /> Copy prompt instead
            </button>
          )}
        </div>

        {error && <p className="mz-error" role="alert">{error}</p>}

        {result?.mode === 'prompt' && (
          <section className="ai-prompt" aria-label="Prompt to copy">
            {result.reason && <p className="mz-muted">{result.reason} Copy the prompt into any assistant, then paste its reply below.</p>}
            <textarea readOnly rows={6} value={`${result.system}\n\n---\n\n${result.user}`} aria-label="Prompt" />
            <button type="button" className="mz-secondary" onClick={() => void copyPrompt(result)}>
              {copied ? <Check size={14} /> : <ClipboardCopy size={14} />} {copied ? 'Copied' : 'Copy prompt'}
            </button>
            <label htmlFor="ai-reply">Paste the reply here</label>
            <textarea id="ai-reply" rows={5} value={reply} onChange={(event) => setReply(event.target.value)} />
            <button type="button" className="mz-primary" disabled={busy || !reply.trim()} onClick={() => void run({ reply })}>
              Read the reply
            </button>
          </section>
        )}

        {result?.mode === 'result' && (
          <section className="ai-result" aria-label="Result">
            <p className="mz-muted">From {result.model}.</p>
            {result.warnings?.map((w) => (
              <p key={w} className="ai-warning" role="status">{w}</p>
            ))}

            {result.variations?.map((v) => (
              <article key={v} className="ai-card">
                <p>{v}</p>
                <button type="button" className="mz-secondary" onClick={() => apply(v)}>
                  {canInsert ? 'Replace selection' : 'Replace sentence'}
                </button>
              </article>
            ))}

            {result.text !== undefined && (
              <article className="ai-card">
                <p className="ai-pre">{result.text}</p>
                <button
                  type="button"
                  className="mz-secondary"
                  disabled={!INLINE[result.action] && !canInsert}
                  title={!INLINE[result.action] && !canInsert ? 'Open the Write view to insert this' : undefined}
                  onClick={() => apply(result.text ?? '')}
                >
                  {INLINE[result.action] ? (canInsert ? 'Replace selection' : 'Replace sentence') : 'Insert at cursor'}
                </button>
              </article>
            )}

            {result.claims?.map((c, i) => (
              <article key={`${i}-${c.sentence}`} className={`ai-card ai-claim ai-claim-${c.status}`}>
                <p>
                  <span className="ai-claim-status">{STATUS_LABEL[c.status]}</span> {c.sentence}
                </p>
                <p className="mz-muted">{c.reason}</p>
                {c.suggestedCiteKeys.length > 0 && <p className="mz-muted">Could cite: {c.suggestedCiteKeys.join(', ')}</p>}
              </article>
            ))}
            {result.claims && result.claims.length === 0 && <p className="mz-muted">No factual claims found to check.</p>}
            {applied !== null && <p className="mz-muted" role="status">Applied.</p>}
          </section>
        )}
      </div>
    </aside>
  )
}
