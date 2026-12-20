import type { AiProvider } from '../shared/types.js'

/** A failure the person can act on. `hint` says what to do about it; `status` is the HTTP status to answer with. */
export class ProviderError extends Error {
  hint: string | null
  status: number
  constructor(message: string, hint: string | null = null, status = 502) {
    super(message)
    this.name = 'ProviderError'
    this.hint = hint
    this.status = status
  }
}

/** What the browser sends to choose a model. Keys are used for this request only and never stored or logged. */
export interface ProviderConfig {
  provider: AiProvider
  model?: string
  apiKey?: string
}

export interface LlmCall {
  system: string
  prompt: string
  /** Ask the provider for a JSON object where it supports that. */
  json?: boolean
  signal?: AbortSignal
}

export interface LlmReply {
  text: string
  model: string
}

export interface Llm {
  label: string
  generate(call: LlmCall): Promise<LlmReply>
}

export interface Capabilities {
  groqAvailable: boolean
  localCliEnabled: boolean
  detectedClis: { claude: boolean; agy: boolean }
}
