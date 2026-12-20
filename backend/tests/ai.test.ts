import { describe, expect, it, vi } from 'vitest'
import { runAssist, onlyAllowed, AssistInputError, gatherSources } from '../src/lib/writeAi.js'
import { localCliEnabled, type CliRunner } from '../src/lib/llm/cli.js'
import { createLlm, missingReason, DEFAULT_MODELS } from '../src/lib/llm/providers.js'
import { ProviderError } from '../src/lib/llm/types.js'
import { ensureCiteKeys } from '../src/lib/shared/citations.js'
import type { Source } from '../src/lib/shared/types.js'

const base = (over: Partial<Source>): Source => ({ id: 'x', authors: [], title: '', year: '', container: '', url: '', doi: '', ...over })
const sources = ensureCiteKeys([
  base({ id: '1', authors: ['Smith, John'], title: 'Deep learning', year: '2024', notes: 'Models improve with more data.' }),
  base({ id: '2', authors: ['Wong, Mei'], title: 'On citation', year: '2021' }),
]).sources

const groqReturning = (json: unknown) => vi.fn(async () => ({ text: typeof json === 'string' ? json : JSON.stringify(json), model: 'mock' }))
const deps = (json: unknown) => ({ groqChat: groqReturning(json), env: { GROQ_API_KEY: 'k' } as NodeJS.ProcessEnv })
const groq = { provider: 'groq' as const }

describe('provider gating', () => {
  it('local CLIs are off in production unless enabled, on in development', () => {
    expect(localCliEnabled({ NODE_ENV: 'production' })).toBe(false)
    expect(localCliEnabled({ NODE_ENV: 'production', ENABLE_LOCAL_CLI_AI: 'true' })).toBe(true)
    expect(localCliEnabled({ NODE_ENV: 'development' })).toBe(true)
    expect(localCliEnabled({ NODE_ENV: 'development', ENABLE_LOCAL_CLI_AI: 'false' })).toBe(false)
  })

  it('says why a configuration cannot run', () => {
    const prod = { NODE_ENV: 'production' } as NodeJS.ProcessEnv
    expect(missingReason({ provider: 'none' }, { env: prod })).toMatch(/No model/)
    expect(missingReason({ provider: 'anthropic' }, { env: prod })).toMatch(/Claude API key/)
    expect(missingReason({ provider: 'anthropic', apiKey: 'sk-x' }, { env: prod })).toBeNull()
    expect(missingReason({ provider: 'gemini' }, { env: prod })).toMatch(/Gemini API key/)
    expect(missingReason({ provider: 'claude-cli' }, { env: prod })).toMatch(/turned off/)
    expect(missingReason({ provider: 'agy-cli' }, { env: { ...prod, ENABLE_LOCAL_CLI_AI: 'true' } })).toBeNull()
    expect(missingReason({ provider: 'groq' }, { env: prod })).toMatch(/not configured/)
    expect(() => createLlm({ provider: 'claude-cli' }, { env: prod })).toThrow(ProviderError)
  })
})

describe('the five actions through a model', () => {
  it('variations: drops repeats of the original and strips unknown citations', async () => {
    const original = 'Models help writers [@smith2024].'
    const res = await runAssist(
      { action: 'variations', text: original, sources, provider: groq },
      deps({ variations: [original, 'Writers gain from models [@smith2024].', 'Tools aid writers [@ghost9].'] }),
    )
    expect(res.mode).toBe('result')
    if (res.mode !== 'result') return
    expect(res.variations).toEqual(['Writers gain from models [@smith2024].', 'Tools aid writers.'])
    expect(res.warnings?.join(' ')).toContain('ghost9')
  })

  it('tighten: warns when a citation was dropped', async () => {
    const res = await runAssist(
      { action: 'tighten', text: 'It is the case that models help [@smith2024] and tools help too [@wong2021].', sources, provider: groq },
      deps({ text: 'Models help [@smith2024] and so do tools.' }),
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.text).toContain('[@smith2024]')
    expect(res.warnings?.join(' ')).toContain('wong2021')
  })

  it('outline: only the ticked sources may be cited', async () => {
    const res = await runAssist(
      { action: 'outline', text: 'Effects of models', sources, citeKeys: ['smith2024'], provider: groq },
      deps({ text: '- Models improve [@smith2024]\n- Citation matters [@wong2021]' }),
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.text).toContain('[@smith2024]')
    expect(res.text).not.toContain('wong2021')
    expect(res.warnings?.join(' ')).toContain('wong2021')
  })

  it('draft_paragraph: cites only what was supplied', async () => {
    const res = await runAssist(
      { action: 'draft_paragraph', text: '- models improve with data', sources, citeKeys: ['smith2024'], provider: groq },
      deps({ text: 'Models improve with data [@smith2024]. Others disagree [@nobody2000].' }),
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.text).toBe('Models improve with data [@smith2024]. Others disagree.')
  })

  it('check_claims: keeps statuses and filters suggested keys', async () => {
    const res = await runAssist(
      // wong2021 is ticked, so the model may suggest it; ghost1 was never supplied, so it is dropped.
      { action: 'check_claims', text: 'Models improve with data [@smith2024]. Sky is green.', sources, citeKeys: ['smith2024', 'wong2021'], provider: groq },
      deps({
        claims: [
          { sentence: 'Models improve with data.', status: 'supported', reason: 'Notes say so.', suggestedCiteKeys: ['smith2024'] },
          { sentence: 'Sky is green.', status: 'needs_citation', reason: 'No source.', suggestedCiteKeys: ['ghost1', 'wong2021'] },
        ],
      }),
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.claims?.map((c) => c.status)).toEqual(['supported', 'needs_citation'])
    expect(res.claims?.[1].suggestedCiteKeys).toEqual(['wong2021'])
  })

  it('rejects a reply that is not the expected shape', async () => {
    await expect(runAssist({ action: 'tighten', text: 'Some text here.', sources, provider: groq }, deps({ nope: 1 }))).rejects.toBeInstanceOf(ProviderError)
  })

  it('rejects empty and oversized input', async () => {
    await expect(runAssist({ action: 'tighten', text: '   ', sources, provider: groq }, deps({}))).rejects.toBeInstanceOf(AssistInputError)
    await expect(runAssist({ action: 'tighten', text: 'x'.repeat(12_001), sources, provider: groq }, deps({}))).rejects.toBeInstanceOf(AssistInputError)
  })

  it('grounds claim checks in the cited sources, not the whole library', () => {
    const block = gatherSources(sources, 'check_claims', 'A claim [@smith2024].')
    expect(block.keys).toEqual(['smith2024'])
    expect(block.text).toContain('Models improve with more data.')
  })
})

describe('copy-prompt and paste-reply', () => {
  it('returns the prompt, with the reason, when no model is connected', async () => {
    const res = await runAssist({ action: 'tighten', text: 'Some text [@smith2024].', sources, provider: { provider: 'none' } }, { env: {} })
    expect(res.mode).toBe('prompt')
    if (res.mode !== 'prompt') return
    expect(res.user).toContain('Some text [@smith2024].')
    expect(res.system).toContain('JSON')
    expect(res.reason).toMatch(/No model/)
  })

  it('returns the prompt on request even when a model is connected, and calls nothing', async () => {
    const d = deps({ text: 'x' })
    const res = await runAssist({ action: 'tighten', text: 'Some text.', sources, provider: groq, promptOnly: true }, d)
    expect(res.mode).toBe('prompt')
    expect(d.groqChat).not.toHaveBeenCalled()
  })

  it('reads a pasted reply through the same checks, even inside a code fence', async () => {
    const res = await runAssist(
      { action: 'draft_paragraph', text: '- a point', sources, citeKeys: ['smith2024'], provider: { provider: 'none' }, reply: 'Here you go:\n```json\n{"text": "A point [@smith2024] and [@fake1]."}\n```' },
      { env: {} },
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.model).toBe('pasted reply')
    expect(res.text).toBe('A point [@smith2024] and.')
  })
})

describe('onlyAllowed', () => {
  it('removes only unknown keys and tidies spacing', () => {
    const r = onlyAllowed('One [@a1] two [@b2, p. 4] three.', new Set(['a1']))
    expect(r.text).toBe('One [@a1] two three.')
    expect(r.removed).toEqual(['b2'])
  })
})

describe('personal providers', () => {
  it('Claude key: calls the Messages API with the key and the default model, and never echoes the key', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body)).model).toBe(DEFAULT_MODELS.anthropic)
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"text":"Tight [@smith2024]."}' }], model: 'claude-x' }), { status: 200 })
    })
    const res = await runAssist(
      { action: 'tighten', text: 'Tight [@smith2024].', sources, provider: { provider: 'anthropic', apiKey: 'sk-secret' } },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: {} },
    )
    expect(res.mode).toBe('result')
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-secret')
    expect(JSON.stringify(res)).not.toContain('sk-secret')
  })

  it('Gemini key: sends the key in a header, not the URL', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"text":"Ok [@smith2024]."}' }] } }] }), { status: 200 }))
    const res = await runAssist(
      { action: 'tighten', text: 'Ok [@smith2024].', sources, provider: { provider: 'gemini', apiKey: 'g-secret' } },
      { fetchImpl: fetchImpl as unknown as typeof fetch, env: {} },
    )
    expect(res.mode).toBe('result')
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).not.toContain('g-secret')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('g-secret')
  })

  it('turns a rejected key into an actionable error', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'invalid x-api-key' } }), { status: 401 }))
    await expect(
      runAssist({ action: 'tighten', text: 'Some text.', sources, provider: { provider: 'anthropic', apiKey: 'bad' } }, { fetchImpl: fetchImpl as unknown as typeof fetch, env: {} }),
    ).rejects.toMatchObject({ status: 401, hint: expect.stringContaining('AI settings') })
  })

  it('rejects a model name that could smuggle anything into a URL or argument', async () => {
    await expect(
      runAssist({ action: 'tighten', text: 'Some text.', sources, provider: { provider: 'gemini', apiKey: 'k', model: '../../x?key=1' } }, { fetchImpl: vi.fn() as unknown as typeof fetch, env: {} }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('claude CLI: runs through the injected runner with tools disabled and reads the JSON envelope', async () => {
    const runner: CliRunner = vi.fn(async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ result: '{"text":"Short [@smith2024]."}', is_error: false, modelUsage: { 'claude-test': {} } }),
      stderr: '',
      timedOut: false,
      authPrompted: false,
    }))
    const res = await runAssist(
      { action: 'tighten', text: 'Short [@smith2024].', sources, provider: { provider: 'claude-cli' } },
      { cliRunner: runner, env: { NODE_ENV: 'development' } as NodeJS.ProcessEnv },
    )
    expect(res.mode).toBe('result')
    const req = (runner as unknown as { mock: { calls: [{ command: string; args: string[] }][] } }).mock.calls[0][0]
    expect(req.command).toBe('claude')
    expect(req.args).toContain('--safe-mode')
    expect(req.args[req.args.indexOf('--tools') + 1]).toBe('')
  })

  it('agy CLI: reads the streamed result', async () => {
    const runner: CliRunner = vi.fn(async () => ({
      exitCode: 0,
      stdout: [
        JSON.stringify({ event: 'init', init: { model: 'agy-m' } }),
        JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '{"text":"Done [@smith2024]."}' } }),
      ].join('\n'),
      stderr: '',
      timedOut: false,
      authPrompted: false,
    }))
    const res = await runAssist(
      { action: 'tighten', text: 'Done [@smith2024].', sources, provider: { provider: 'agy-cli' } },
      { cliRunner: runner, env: { NODE_ENV: 'development' } as NodeJS.ProcessEnv },
    )
    if (res.mode !== 'result') throw new Error('expected a result')
    expect(res.text).toBe('Done [@smith2024].')
  })

  it('a CLI provider falls back to the prompt where local CLIs are disabled', async () => {
    const runner = vi.fn()
    const res = await runAssist(
      { action: 'tighten', text: 'Some text.', sources, provider: { provider: 'claude-cli' } },
      { cliRunner: runner as unknown as CliRunner, env: { NODE_ENV: 'production' } as NodeJS.ProcessEnv },
    )
    expect(res.mode).toBe('prompt')
    expect(runner).not.toHaveBeenCalled()
  })
})
