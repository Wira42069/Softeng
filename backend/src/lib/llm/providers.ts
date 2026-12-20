// FlowDraft's model hub. Six ways to run an AI action:
//   none        Copy-prompt / paste-reply. No model, no key. Free and Pro.
//   groq        FlowDraft's own server key. Pro only (checked by the route).
//   anthropic   The person's own Claude API key, sent with the request. Free and Pro.
//   gemini      The person's own Gemini API key, sent with the request. Free and Pro.
//   claude-cli  The person's installed `claude`. Only where local CLIs are enabled.
//   agy-cli     The person's installed `agy` (Antigravity). Only where local CLIs are enabled.
// A personal key is used for the one request and is never stored or logged.

import { cliGenerate, detectClis, localCliEnabled, type CliRunner } from './cli.js'
import { ProviderError, type Capabilities, type Llm, type LlmCall, type LlmReply, type ProviderConfig } from './types.js'

export const GROQ_MODEL = 'openai/gpt-oss-120b'
export const DEFAULT_MODELS = { anthropic: 'claude-sonnet-5-5', gemini: 'gemini-2.5-flash' } as const

const MODEL_PATTERN = /^[\w.:/-]{1,80}$/

export interface LlmDeps {
  fetchImpl?: typeof fetch
  cliRunner?: CliRunner
  /** FlowDraft's hosted Groq call. Defaults to the groq-sdk client on GROQ_API_KEY. */
  groqChat?: (call: LlmCall) => Promise<LlmReply>
  env?: NodeJS.ProcessEnv
}

/** Why a configuration cannot run a live call, or null when it can. 'none' always answers with a prompt instead. */
export function missingReason(config: ProviderConfig, deps: LlmDeps = {}): string | null {
  const env = deps.env ?? process.env
  switch (config.provider) {
    case 'none':
      return 'No model is connected.'
    case 'groq':
      return env.GROQ_API_KEY || deps.groqChat ? null : 'The hosted model is not configured on this server.'
    case 'anthropic':
      return config.apiKey?.trim() ? null : 'Add your Claude API key in AI settings.'
    case 'gemini':
      return config.apiKey?.trim() ? null : 'Add your Gemini API key in AI settings.'
    case 'claude-cli':
    case 'agy-cli':
      return localCliEnabled(env) ? null : 'Local CLI models are turned off on this server.'
  }
}

function modelOf(config: ProviderConfig, fallback: string): string {
  const model = config.model?.trim()
  if (!model) return fallback
  if (!MODEL_PATTERN.test(model)) throw new ProviderError('That model name is not valid.', null, 400)
  return model
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string }
    const e = body.error
    return typeof e === 'string' ? e : (e?.message ?? '')
  } catch {
    return ''
  }
}

function explainHttp(name: string, status: number, detail: string): ProviderError {
  if (status === 401 || status === 403) return new ProviderError(`${name} rejected the API key.`, 'Check the key in AI settings.', 401)
  if (status === 404) return new ProviderError(`${name} does not offer that model.`, 'Choose another model in AI settings.', 404)
  if (status === 429) return new ProviderError(`${name} is rate limiting this key right now.`, 'Wait a minute and try again.', 429)
  return new ProviderError(`${name} returned an error${detail ? `: ${detail.slice(0, 200)}` : ` (${status})`}.`)
}

async function anthropicGenerate(config: ProviderConfig, call: LlmCall, fetchImpl: typeof fetch): Promise<LlmReply> {
  const model = modelOf(config, DEFAULT_MODELS.anthropic)
  let res: Response
  try {
    res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': config.apiKey!.trim(), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 4096, system: call.system, messages: [{ role: 'user', content: call.prompt }] }),
      signal: call.signal ?? AbortSignal.timeout(90_000),
    })
  } catch (error) {
    call.signal?.throwIfAborted()
    throw new ProviderError(`Could not reach Anthropic: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!res.ok) throw explainHttp('Anthropic', res.status, await readError(res))
  const body = (await res.json()) as { content?: { type: string; text?: string }[]; model?: string; stop_reason?: string }
  const text = (body.content ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('').trim()
  if (!text) throw new ProviderError('Claude sent back an empty answer.', 'Try again, or use the copy-prompt route.')
  if (body.stop_reason === 'max_tokens') throw new ProviderError('The reply was cut off before it finished. Try a shorter text.')
  return { text, model: body.model ?? model }
}

async function geminiGenerate(config: ProviderConfig, call: LlmCall, fetchImpl: typeof fetch): Promise<LlmReply> {
  const model = modelOf(config, DEFAULT_MODELS.gemini)
  let res: Response
  try {
    res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey!.trim() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: call.system }] },
        contents: [{ role: 'user', parts: [{ text: call.prompt }] }],
        generationConfig: { ...(call.json ? { responseMimeType: 'application/json' } : {}), maxOutputTokens: 4096 },
      }),
      signal: call.signal ?? AbortSignal.timeout(90_000),
    })
  } catch (error) {
    call.signal?.throwIfAborted()
    throw new ProviderError(`Could not reach Gemini: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!res.ok) throw explainHttp('Gemini', res.status, await readError(res))
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] }
  const candidate = body.candidates?.[0]
  const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
  if (!text) throw new ProviderError('Gemini sent back an empty answer.', 'Try again, or use the copy-prompt route.')
  if (candidate?.finishReason === 'MAX_TOKENS') throw new ProviderError('The reply was cut off before it finished. Try a shorter text.')
  return { text, model }
}

async function defaultGroqChat(call: LlmCall): Promise<LlmReply> {
  const { Groq } = await import('groq-sdk')
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY })
  try {
    const completion = await groq.chat.completions.create(
      {
        model: GROQ_MODEL,
        messages: [
          { role: 'system', content: call.system },
          { role: 'user', content: call.prompt },
        ],
        temperature: 0.4,
        max_completion_tokens: 2000,
        ...(call.json ? { response_format: { type: 'json_object' as const } } : {}),
      },
      call.signal ? { signal: call.signal } : undefined,
    )
    const text = completion.choices[0]?.message?.content?.trim() ?? ''
    if (!text) throw new ProviderError('The hosted model sent back an empty answer.', 'Try again.')
    return { text, model: GROQ_MODEL }
  } catch (error) {
    if (error instanceof ProviderError) throw error
    call.signal?.throwIfAborted()
    console.error('Groq call failed', error instanceof Error ? error.message : error)
    throw new ProviderError('The hosted model is unavailable right now.', 'Try again, or use your own model.')
  }
}

/** A model for a configuration. Throws a ProviderError when it cannot run, so a route answers with the reason. */
export function createLlm(config: ProviderConfig, deps: LlmDeps = {}): Llm {
  const reason = missingReason(config, deps)
  if (reason) throw new ProviderError(reason, null, 400)
  const fetchImpl = deps.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  switch (config.provider) {
    case 'groq':
      return { label: `FlowDraft Pro (${GROQ_MODEL})`, generate: (call) => (deps.groqChat ?? defaultGroqChat)(call) }
    case 'anthropic':
      return { label: 'Your Claude key', generate: (call) => anthropicGenerate(config, call, fetchImpl) }
    case 'gemini':
      return { label: 'Your Gemini key', generate: (call) => geminiGenerate(config, call, fetchImpl) }
    case 'claude-cli':
    case 'agy-cli': {
      const provider = config.provider
      const model = config.model?.trim() ?? ''
      if (model && !MODEL_PATTERN.test(model)) throw new ProviderError('That model name is not valid.', null, 400)
      return { label: provider === 'claude-cli' ? 'Your Claude CLI' : 'Your Antigravity CLI', generate: (call) => cliGenerate(provider, model, call, deps.cliRunner) }
    }
    case 'none':
      throw new ProviderError('No model is connected.', null, 400)
  }
}

export async function capabilities(env: NodeJS.ProcessEnv = process.env): Promise<Capabilities> {
  const enabled = localCliEnabled(env)
  return {
    groqAvailable: Boolean(env.GROQ_API_KEY),
    localCliEnabled: enabled,
    detectedClis: enabled ? await detectClis(env) : { claude: false, agy: false },
  }
}
