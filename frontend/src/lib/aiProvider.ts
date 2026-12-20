// Which model runs the AI actions, chosen per browser. Free and Pro can both pick:
//   auto         the hosted model on Pro; the copy-prompt route on Free
//   none         copy the prompt into any assistant and paste its reply back
//   groq         FlowDraft's hosted model (Pro)
//   anthropic    the person's own Claude API key
//   gemini       the person's own Gemini API key
//   claude-cli   the `claude` program on the machine that runs the server (development, or where enabled)
//   agy-cli      the `agy` (Antigravity) program on that machine
// A personal key lives in this browser's localStorage and goes to the server with each request,
// which uses it for that one call. It is never saved on the server or in the database.

import { useEffect, useState } from 'react'
import { api } from './api'
import { AI_PROVIDERS } from './shared/types'
import type { AiAction, AiProvider, AiResult, Source } from './shared/types'

export type ChosenProvider = AiProvider | 'auto'

export interface AiSettings {
  provider: ChosenProvider
  claudeKey: string
  geminiKey: string
  /** An optional model name for the chosen provider; blank uses its default. */
  models: Partial<Record<AiProvider, string>>
}

const KEY = 'flowdraft-ai-provider'
const EVENT = 'flowdraft:ai-settings'

export const DEFAULT_AI_SETTINGS: AiSettings = { provider: 'auto', claudeKey: '', geminiKey: '', models: {} }

export function loadAiSettings(): AiSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<AiSettings> | null
    if (!raw || typeof raw !== 'object') return DEFAULT_AI_SETTINGS
    const provider = raw.provider === 'auto' || (AI_PROVIDERS as readonly string[]).includes(String(raw.provider)) ? (raw.provider as ChosenProvider) : 'auto'
    return {
      provider,
      claudeKey: typeof raw.claudeKey === 'string' ? raw.claudeKey : '',
      geminiKey: typeof raw.geminiKey === 'string' ? raw.geminiKey : '',
      models: raw.models && typeof raw.models === 'object' ? raw.models : {},
    }
  } catch {
    return DEFAULT_AI_SETTINGS
  }
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // storage unavailable; the choice just won't persist
  }
  window.dispatchEvent(new Event(EVENT))
}

export function clearAiKeys(): void {
  saveAiSettings({ ...loadAiSettings(), claudeKey: '', geminiKey: '' })
}

// The settings, kept current when they change in this tab (the settings dialog) or in another one.
export function useAiSettings(): AiSettings {
  const [settings, setSettings] = useState(loadAiSettings)
  useEffect(() => {
    const refresh = () => setSettings(loadAiSettings())
    window.addEventListener(EVENT, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(EVENT, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  return settings
}

/** What actually runs: 'auto' becomes the hosted model on Pro and the copy-prompt route on Free. */
export function effectiveProvider(settings: AiSettings, isPro: boolean): AiProvider {
  if (settings.provider !== 'auto') return settings.provider
  return isPro ? 'groq' : 'none'
}

/** True when the person brought their own model, so the Free plan's AI lock does not apply to them. */
export function usesPersonalModel(settings: AiSettings): boolean {
  switch (settings.provider) {
    case 'anthropic':
      return Boolean(settings.claudeKey.trim())
    case 'gemini':
      return Boolean(settings.geminiKey.trim())
    case 'claude-cli':
    case 'agy-cli':
      return true
    default:
      return false
  }
}

export function providerConfig(settings: AiSettings, isPro: boolean): { provider: AiProvider; model?: string; apiKey?: string } {
  const provider = effectiveProvider(settings, isPro)
  const model = settings.models[provider]?.trim()
  const apiKey = provider === 'anthropic' ? settings.claudeKey.trim() : provider === 'gemini' ? settings.geminiKey.trim() : ''
  return { provider, ...(model ? { model } : {}), ...(apiKey ? { apiKey } : {}) }
}

export function providerLabel(provider: AiProvider): string {
  return {
    none: 'Copy prompt only',
    groq: 'FlowDraft hosted model (Pro)',
    anthropic: 'My Claude API key',
    gemini: 'My Gemini API key',
    'claude-cli': 'Claude CLI on this computer',
    'agy-cli': 'Antigravity (agy) CLI on this computer',
  }[provider]
}

export interface AssistArgs {
  action: AiAction
  text: string
  title?: string
  topic?: string
  sources: Source[]
  citeKeys?: string[]
  promptOnly?: boolean
  reply?: string
}

export async function runAssist(args: AssistArgs, settings: AiSettings, isPro: boolean): Promise<AiResult> {
  const res = await api.post<AiResult>('/api/ai/assist', { ...args, providerConfig: providerConfig(settings, isPro) })
  return res.data
}

export interface AiCapabilities {
  groqAvailable: boolean
  localCliEnabled: boolean
  detectedClis: { claude: boolean; agy: boolean }
}

export async function fetchCapabilities(): Promise<AiCapabilities> {
  const res = await api.get<AiCapabilities>('/api/ai/capabilities')
  return res.data
}
