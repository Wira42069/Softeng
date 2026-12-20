import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookMarked, Pencil, Plus, Quote, Search, Trash2, TextCursorInput, X } from 'lucide-react'
import { api } from '../lib/api'
import { errorMessage } from '../lib/me'
import { isValidCiteKey } from '../lib/shared/citations'
import {
  CITATION_STYLES,
  emptySource,
  ensureCiteKeys,
  inTextCitation,
  referenceListTitle,
  referenceText,
  type CitationStyle,
  type Source,
} from '../lib/citations'

interface SourcesPanelProps {
  sources: Source[]
  style: CitationStyle
  canInsert: boolean // false outside the Write stage, where there is no editor to insert into
  saveStatus: 'saved' | 'saving' | 'error'
  /** Where the list lives: "this draft", or "every chapter" for a project. */
  scope: 'draft' | 'project'
  /** How many times the open chapter cites each source, by citeKey. */
  citedCounts: Map<string, number>
  /** A source to bring into view and highlight, e.g. from a citation's "Show source". */
  focusKey?: string | null
  onChange: (sources: Source[]) => void
  onStyleChange: (style: CitationStyle) => void
  /** Inserts the in-text citation as plain text (how citations worked before they were structured). */
  onInsert: (text: string) => void
  /** Inserts a real citation that points at the source. */
  onCite: (source: Source, locator: string) => void
  onClose: () => void
}

export default function SourcesPanel({
  sources,
  style,
  canInsert,
  saveStatus,
  scope,
  citedCounts,
  focusKey,
  onChange,
  onStyleChange,
  onInsert,
  onCite,
  onClose,
}: SourcesPanelProps) {
  const [doi, setDoi] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [editing, setEditing] = useState<Source | null>(null)
  const [locator, setLocator] = useState('')
  const focusRef = useRef<HTMLLIElement | null>(null)

  useEffect(() => {
    if (focusKey) focusRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focusKey])

  async function handleLookup(event: FormEvent) {
    event.preventDefault()
    if (!doi.trim()) return
    setLookupBusy(true)
    setLookupError('')
    try {
      const res = await api.get<{ source: Omit<Source, 'id'> }>('/api/citations/doi', {
        params: { doi: doi.trim() },
      })
      setEditing({ ...emptySource(), ...res.data.source })
      setDoi('')
    } catch (error) {
      setLookupError(errorMessage(error, 'Could not look up that DOI.'))
    } finally {
      setLookupBusy(false)
    }
  }

  function saveEditing(source: Source) {
    const exists = sources.some((item) => item.id === source.id)
    // A new source gets its cite key here; one that already has a key keeps it, so citations never move.
    onChange(ensureCiteKeys(exists ? sources.map((item) => (item.id === source.id ? source : item)) : [...sources, source]).sources)
    setEditing(null)
  }

  function removeSource(source: Source) {
    const uses = source.citeKey ? (citedCounts.get(source.citeKey) ?? 0) : 0
    if (uses > 0 && !window.confirm(`This source is cited ${uses} time${uses === 1 ? '' : 's'} in this chapter. If you delete it, those citations will show as missing. Delete it?`)) return
    onChange(sources.filter((item) => item.id !== source.id))
  }

  return (
    <aside className="mz-drawer" aria-label="Sources and citations">
      <header className="mz-drawer-header">
        <h2>
          <BookMarked size={17} /> Sources
        </h2>
        <span className={`mz-status mz-status-${saveStatus}`}>
          {saveStatus === 'saving' ? 'Saving...' : saveStatus === 'error' ? 'Not saved' : 'Saved'}
        </span>
        <button className="icon-button" type="button" aria-label="Close sources" onClick={onClose}>
          <X size={16} />
        </button>
      </header>

      <div className="mz-drawer-body">
        <div className="mz-row">
          <label htmlFor="mz-style">Citation style</label>
          <select
            id="mz-style"
            value={style}
            onChange={(event) => onStyleChange(event.target.value as CitationStyle)}
          >
            {CITATION_STYLES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <form className="mz-lookup" onSubmit={handleLookup}>
          <label htmlFor="mz-doi">Add by DOI</label>
          <div className="mz-row">
            <input
              id="mz-doi"
              value={doi}
              placeholder="10.1000/xyz123"
              onChange={(event) => setDoi(event.target.value)}
            />
            <button type="submit" className="mz-secondary" disabled={lookupBusy || !doi.trim()}>
              <Search size={14} /> {lookupBusy ? 'Looking up...' : 'Look up'}
            </button>
          </div>
          {lookupError && <p className="mz-error" role="alert">{lookupError}</p>}
        </form>

        <button type="button" className="mz-secondary mz-wide" onClick={() => setEditing(emptySource())}>
          <Plus size={14} /> Add a source manually
        </button>

        <p className="mz-muted">
          {scope === 'project' ? 'These sources are shared by every chapter of the project.' : 'These sources belong to this draft.'}
        </p>

        <div className="mz-row">
          <label htmlFor="mz-locator">Page or section for the next citation</label>
          <input
            id="mz-locator"
            value={locator}
            maxLength={60}
            placeholder="optional: p. 7, §3.2, Eq. 4"
            onChange={(event) => setLocator(event.target.value)}
          />
        </div>

        {editing && (
          <SourceForm
            source={editing}
            otherKeys={sources.filter((item) => item.id !== editing.id).map((item) => item.citeKey ?? '')}
            onCancel={() => setEditing(null)}
            onSave={saveEditing}
          />
        )}

        {sources.length === 0 && !editing ? (
          <p className="mz-muted">
            No sources yet. Add one above, then insert an in-text citation while you write. Your
            {' '}{referenceListTitle(style).toLowerCase()} list is added to the preview and exports automatically.
          </p>
        ) : (
          <ul className="mz-source-list">
            {sources.map((source) => (
              <li
                key={source.id}
                ref={source.citeKey && source.citeKey === focusKey ? focusRef : undefined}
                className={`mz-source${source.citeKey && source.citeKey === focusKey ? ' is-focused' : ''}`}
              >
                {source.citeKey && (
                  <span className="mz-cite-key" title="The key a citation uses to point at this source">
                    {source.citeKey}
                    {(citedCounts.get(source.citeKey) ?? 0) > 0 && <em> · cited {citedCounts.get(source.citeKey)}×</em>}
                  </span>
                )}
                <p className="mz-source-text">{referenceText(source, style) || 'Untitled source'}</p>
                <div className="mz-source-actions">
                  <button
                    type="button"
                    className="mz-secondary"
                    disabled={!canInsert}
                    title={canInsert ? 'Insert a citation at the cursor' : 'Switch to the Write tab to insert'}
                    onClick={() => onCite(source, locator)}
                  >
                    <Quote size={13} /> Cite {inTextCitation(source, style, { locator, number: 1 })}
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Insert as plain text"
                    title="Insert the citation as plain text instead"
                    disabled={!canInsert}
                    onClick={() => onInsert(inTextCitation(source, style, { locator }))}
                  >
                    <TextCursorInput size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Edit source"
                    onClick={() => setEditing(source)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button danger-button"
                    aria-label="Delete source"
                    onClick={() => removeSource(source)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}

function SourceForm({
  source,
  otherKeys,
  onSave,
  onCancel,
}: {
  source: Source
  otherKeys: string[]
  onSave: (source: Source) => void
  onCancel: () => void
}) {
  const [authors, setAuthors] = useState(source.authors.join('\n'))
  const [title, setTitle] = useState(source.title)
  const [year, setYear] = useState(source.year)
  const [container, setContainer] = useState(source.container)
  const [url, setUrl] = useState(source.url)
  const [doi, setDoi] = useState(source.doi)
  const [citeKey, setCiteKey] = useState(source.citeKey ?? '')
  const [notes, setNotes] = useState(source.notes ?? '')
  const keyError =
    citeKey.trim() && !isValidCiteKey(citeKey.trim())
      ? 'Start with a letter; use letters, digits and - _ . : only.'
      : otherKeys.includes(citeKey.trim())
        ? 'Another source already uses this key.'
        : ''

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (keyError) return
    onSave({
      ...source,
      citeKey: citeKey.trim() || undefined,
      notes: notes.trim() || undefined,
      authors: authors.split('\n').map((line) => line.trim()).filter(Boolean),
      title: title.trim(),
      year: year.trim(),
      container: container.trim(),
      url: url.trim(),
      doi: doi.trim(),
    })
  }

  return (
    <form className="mz-form" onSubmit={handleSubmit}>
      <label htmlFor="mz-authors">Authors (one per line, "Family, Given")</label>
      <textarea
        id="mz-authors"
        rows={3}
        value={authors}
        placeholder={'Smith, Jane\nOkafor, Chidi'}
        onChange={(event) => setAuthors(event.target.value)}
      />
      <label htmlFor="mz-title">Title</label>
      <input id="mz-title" required value={title} onChange={(event) => setTitle(event.target.value)} />
      <div className="mz-row">
        <div className="mz-grow">
          <label htmlFor="mz-year">Year</label>
          <input id="mz-year" value={year} maxLength={10} onChange={(event) => setYear(event.target.value)} />
        </div>
        <div className="mz-grow-2">
          <label htmlFor="mz-container">Journal, website or publisher</label>
          <input id="mz-container" value={container} onChange={(event) => setContainer(event.target.value)} />
        </div>
      </div>
      <label htmlFor="mz-url">URL</label>
      <input id="mz-url" type="url" value={url} onChange={(event) => setUrl(event.target.value)} />
      <label htmlFor="mz-doi-field">DOI</label>
      <input id="mz-doi-field" value={doi} onChange={(event) => setDoi(event.target.value)} />
      <label htmlFor="mz-citekey">Cite key (leave blank to assign one)</label>
      <input id="mz-citekey" value={citeKey} maxLength={64} placeholder="smith2024" onChange={(event) => setCiteKey(event.target.value)} />
      {keyError && <p className="mz-error" role="alert">{keyError}</p>}
      <label htmlFor="mz-notes">Notes (the Assistant reads these to check claims)</label>
      <textarea id="mz-notes" rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
      <div className="modal-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="mz-primary" disabled={Boolean(keyError)}>Save source</button>
      </div>
    </form>
  )
}
