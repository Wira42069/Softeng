import { useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { errorCode, errorMessage } from '../lib/me'
import { CITATION_STYLES, loadCitationStyle, type CitationStyle } from '../lib/citations'
import type { ProjectDetail } from '../types'

interface NewProjectDialogProps {
  onCreated: (project: ProjectDetail) => void
  onLimit: (message: string) => void
  onClose: () => void
}

// A multi-chapter project: one title, one source list and one citation style, shared by its chapters.
export default function NewProjectDialog({ onCreated, onLimit, onClose }: NewProjectDialogProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [style, setStyle] = useState<CitationStyle>(loadCitationStyle)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api.post<ProjectDetail>('/api/projects', { title, description, citationStyle: style })
      onCreated(res.data)
    } catch (err) {
      if (errorCode(err) === 'DRAFT_LIMIT') {
        onClose()
        onLimit(errorMessage(err, 'You have used all the drafts on the free plan. Upgrade to Pro for unlimited drafts.'))
        return
      }
      setError(errorMessage(err, 'Could not create the project.'))
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <form className="modal new-project-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title" onSubmit={submit}>
        <h2 id="new-project-title">New multi-chapter project</h2>
        <p className="mz-muted">For a thesis, a report or a book: write it chapter by chapter, with one shared list of sources.</p>

        <label htmlFor="np-title">Title</label>
        <input id="np-title" autoFocus required maxLength={200} value={title} placeholder="My thesis" onChange={(event) => setTitle(event.target.value)} />

        <label htmlFor="np-desc">Description (optional)</label>
        <textarea id="np-desc" rows={2} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} />

        <label htmlFor="np-style">Citation style</label>
        <select id="np-style" value={style} onChange={(event) => setStyle(event.target.value as CitationStyle)}>
          {CITATION_STYLES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        {error && <p className="mz-error" role="alert">{error}</p>}

        <div className="modal-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="mz-primary" disabled={busy || !title.trim()}>
            {busy ? 'Creating…' : 'Create project'}
          </button>
        </div>
      </form>
    </div>
  )
}
