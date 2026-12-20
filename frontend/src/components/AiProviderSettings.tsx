import { useEffect, useState } from 'react'
import { fetchCapabilities, saveAiSettings, type AiCapabilities, type AiSettings, type ChosenProvider } from '../lib/aiProvider'

// Which model runs the assistant. Free and Pro can both use their own Claude or Gemini key, a local
// command-line model, or the copy-prompt route. The hosted model is Pro.

interface AiProviderSettingsProps {
  settings: AiSettings
  isPro: boolean
  onClose: () => void
}

export default function AiProviderSettings({ settings, isPro, onClose }: AiProviderSettingsProps) {
  const [draft, setDraft] = useState<AiSettings>(settings)
  const [caps, setCaps] = useState<AiCapabilities | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchCapabilities()
      .then((c) => {
        if (!cancelled) setCaps(c)
      })
      .catch(() => {
        if (!cancelled) setCaps(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const set = (patch: Partial<AiSettings>) => setDraft((d) => ({ ...d, ...patch }))
  const setModel = (provider: keyof AiSettings['models'], value: string) => setDraft((d) => ({ ...d, models: { ...d.models, [provider]: value } }))

  const cliOff = caps ? !caps.localCliEnabled : false
  const options: { value: ChosenProvider; label: string; note: string; disabled?: boolean }[] = [
    { value: 'auto', label: 'Automatic', note: isPro ? 'Uses the FlowDraft hosted model.' : 'Free plan: copy the prompt, or pick your own model below.' },
    { value: 'none', label: 'Copy prompt only', note: 'No model. Copy the prompt into any assistant and paste its reply back. No key needed.' },
    { value: 'groq', label: 'FlowDraft hosted model', note: isPro ? 'Included with Pro.' : 'Part of the Pro plan.', disabled: !isPro || (caps ? !caps.groqAvailable : false) },
    { value: 'anthropic', label: 'My Claude API key', note: 'Your own Anthropic key. You pay Anthropic directly.' },
    { value: 'gemini', label: 'My Gemini API key', note: 'Your own Google AI key.' },
    {
      value: 'claude-cli',
      label: 'Claude CLI on this computer',
      note: cliOff ? 'Turned off on this server.' : caps && !caps.detectedClis.claude ? 'Runs your installed "claude". It was not found on the server’s PATH.' : 'Runs your installed "claude".',
      disabled: cliOff,
    },
    {
      value: 'agy-cli',
      label: 'Antigravity (agy) CLI on this computer',
      note: cliOff ? 'Turned off on this server.' : caps && !caps.detectedClis.agy ? 'Runs your installed "agy". It was not found on the server’s PATH.' : 'Runs your installed "agy".',
      disabled: cliOff,
    },
  ]

  function save() {
    saveAiSettings(draft)
    onClose()
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal ai-settings" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title">
        <h2 id="ai-settings-title">Assistant model</h2>
        <p className="mz-muted">Choose what runs the assistant. This is saved in this browser only.</p>

        <div className="ai-provider-list" role="radiogroup" aria-label="Model">
          {options.map((o) => (
            <label key={o.value} className={`ai-provider${draft.provider === o.value ? ' is-selected' : ''}${o.disabled ? ' is-disabled' : ''}`}>
              <input type="radio" name="ai-provider" value={o.value} checked={draft.provider === o.value} disabled={o.disabled} onChange={() => set({ provider: o.value })} />
              <span>
                <strong>{o.label}</strong>
                <small>{o.note}</small>
              </span>
            </label>
          ))}
        </div>

        {draft.provider === 'anthropic' && (
          <div className="mz-form">
            <label htmlFor="ai-claude-key">Claude API key</label>
            <input id="ai-claude-key" type="password" autoComplete="off" value={draft.claudeKey} placeholder="sk-ant-…" onChange={(e) => set({ claudeKey: e.target.value })} />
            <label htmlFor="ai-claude-model">Model (optional)</label>
            <input id="ai-claude-model" value={draft.models.anthropic ?? ''} placeholder="claude-sonnet-5-5" onChange={(e) => setModel('anthropic', e.target.value)} />
          </div>
        )}
        {draft.provider === 'gemini' && (
          <div className="mz-form">
            <label htmlFor="ai-gemini-key">Gemini API key</label>
            <input id="ai-gemini-key" type="password" autoComplete="off" value={draft.geminiKey} placeholder="AIza…" onChange={(e) => set({ geminiKey: e.target.value })} />
            <label htmlFor="ai-gemini-model">Model (optional)</label>
            <input id="ai-gemini-model" value={draft.models.gemini ?? ''} placeholder="gemini-2.5-flash" onChange={(e) => setModel('gemini', e.target.value)} />
          </div>
        )}
        {(draft.provider === 'claude-cli' || draft.provider === 'agy-cli') && (
          <div className="mz-form">
            <label htmlFor="ai-cli-model">Model (optional)</label>
            <input id="ai-cli-model" value={draft.models[draft.provider] ?? ''} placeholder="leave blank for its default" onChange={(e) => setModel(draft.provider as 'claude-cli' | 'agy-cli', e.target.value)} />
            <p className="mz-muted">This starts the program on the machine that runs the FlowDraft server, so it is meant for running FlowDraft on your own computer.</p>
          </div>
        )}

        {(draft.provider === 'anthropic' || draft.provider === 'gemini') && (
          <p className="mz-muted">
            Your key stays in this browser and is sent with each request to FlowDraft’s server, which passes it to {draft.provider === 'anthropic' ? 'Anthropic' : 'Google'} for that request only. It is never stored on the server or logged. Use a key you can revoke, and not on a shared computer.
          </p>
        )}

        <div className="modal-actions">
          {(draft.claudeKey || draft.geminiKey) && (
            <button type="button" onClick={() => set({ claudeKey: '', geminiKey: '' })}>
              Remove saved keys
            </button>
          )}
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="mz-primary" onClick={save}>Save</button>
        </div>
      </section>
    </div>
  )
}
