import { useEffect, useState, type FormEvent } from 'react'
import { Bookmark, History, RotateCcw, X } from 'lucide-react'
import { api } from '../lib/api'
import { errorMessage } from '../lib/me'
import type { DraftDetail, VersionSummary } from '../types'

interface VersionsPanelProps {
  draftId: string
  onClose: () => void
  onRestore: (draft: DraftDetail) => void
  /** Saves the open chapter first, so a checkpoint holds what is on screen. */
  onBeforeCheckpoint?: () => Promise<void>
}

export default function VersionsPanel({ draftId, onClose, onRestore, onBeforeCheckpoint }: VersionsPanelProps) {
  const [versions, setVersions] = useState<VersionSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [marking, setMarking] = useState(false)
  const [error, setError] = useState('')

  async function fetchVersions() {
    setLoading(true)
    try {
      const res = await api.get<VersionSummary[]>(`/api/drafts/${draftId}/versions`)
      setVersions(res.data)
    } catch (error) {
      console.error('Failed to fetch versions', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (draftId) {
      void fetchVersions()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId])

  async function handleRestore(versionId: string) {
    if (!window.confirm('Are you sure you want to restore this version? Your current progress will be saved as a new version.')) {
      return
    }

    setRestoringId(versionId)
    try {
      const res = await api.post<DraftDetail>(`/api/drafts/${draftId}/restore/${versionId}`)
      onRestore(res.data)
      onClose()
    } catch (error) {
      console.error('Failed to restore version', error)
    } finally {
      setRestoringId(null)
    }
  }

  // A named checkpoint is kept apart from the autosaves, which are trimmed to the latest 50.
  async function handleCheckpoint(event: FormEvent) {
    event.preventDefault()
    const name = label.trim()
    if (!name) return
    setMarking(true)
    setError('')
    try {
      await onBeforeCheckpoint?.()
      await api.post(`/api/drafts/${draftId}/checkpoints`, { label: name })
      setLabel('')
      await fetchVersions()
    } catch (err) {
      setError(errorMessage(err, 'Could not save the checkpoint.'))
    } finally {
      setMarking(false)
    }
  }

  return (
    <aside className="versions-panel">
      <header className="versions-header">
        <div className="versions-title">
          <History size={16} />
          <h3>Version History</h3>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close versions">
          <X size={16} />
        </button>
      </header>

      <form className="checkpoint-form" onSubmit={handleCheckpoint}>
        <label htmlFor="checkpoint-name">Name this moment</label>
        <div className="mz-row">
          <input id="checkpoint-name" value={label} maxLength={80} placeholder="e.g. Before supervisor edits" onChange={(event) => setLabel(event.target.value)} />
          <button type="submit" className="soft-button compact-button" disabled={marking || !label.trim()}>
            <Bookmark size={13} /> {marking ? 'Saving…' : 'Save'}
          </button>
        </div>
        {error && <p className="mz-error" role="alert">{error}</p>}
      </form>

      <div className="versions-list" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {loading ? (
          <p className="muted-copy">Loading history...</p>
        ) : versions.length === 0 ? (
          <p className="muted-copy">No previous versions found.</p>
        ) : (
          versions.map((version, index) => (
            <article key={version.id} className="version-item" style={{ padding: '12px', background: 'var(--panel-strong)', borderRadius: '8px', border: '1px solid var(--line)' }}>
              <div style={{ marginBottom: '8px' }}>
                {version.label && (
                  <span className="checkpoint-chip">
                    <Bookmark size={11} /> {version.label}
                  </span>
                )}
                <strong>{index === 0 ? 'Latest (Now)' : new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(version.createdAt))}</strong>
              </div>
              {index > 0 && (
                <button
                  className="soft-button compact-button"
                  type="button"
                  disabled={restoringId !== null}
                  onClick={() => handleRestore(version.id)}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  <RotateCcw size={14} />
                  {restoringId === version.id ? 'Restoring...' : 'Restore'}
                </button>
              )}
            </article>
          ))
        )}
      </div>
    </aside>
  )
}
