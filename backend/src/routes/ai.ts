import { Router } from 'express'
import { requireUser, userOf } from '../lib/guards.js'
import { aiLimiter } from '../lib/limiters.js'
import { sanitizeSources } from '../lib/sources.js'
import { AI_ACTIONS, AI_PROVIDERS, type AiAction, type AiProvider } from '../lib/shared/types.js'
import { AssistInputError, runAssist } from '../lib/writeAi.js'
import { capabilities } from '../lib/llm/providers.js'
import { ProviderError, type ProviderConfig } from '../lib/llm/types.js'

// The writing assistant, mounted at /api. Free and Pro can both use it: the hosted Groq model is
// Pro only, but a person's own Claude or Gemini key, their local CLI, or the copy-prompt route
// works on either plan.
export const aiRouter = Router()

const isAction = (v: unknown): v is AiAction => typeof v === 'string' && (AI_ACTIONS as readonly string[]).includes(v)
const isProvider = (v: unknown): v is AiProvider => typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v)

aiRouter.get('/ai/capabilities', requireUser, async (_req, res) => {
  try {
    res.json(await capabilities())
  } catch (error) {
    console.error('Reading AI capabilities failed', error instanceof Error ? error.message : error)
    res.json({ groqAvailable: Boolean(process.env.GROQ_API_KEY), localCliEnabled: false, detectedClis: { claude: false, agy: false } })
  }
})

aiRouter.post('/ai/assist', requireUser, aiLimiter, async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  try {
    if (!isAction(body.action)) return res.status(400).json({ error: 'Unknown assistant action.' })
    if (typeof body.text !== 'string') return res.status(400).json({ error: 'Select or write some text first.' })

    const pc = (body.providerConfig ?? {}) as Record<string, unknown>
    const provider: AiProvider = isProvider(pc.provider) ? pc.provider : 'none'
    // The hosted model is the one paid feature here.
    if (provider === 'groq' && !userOf(res).isPro) {
      return res.status(403).json({ error: 'The hosted model is part of the Pro plan. Use your own Claude or Gemini key, or the copy-prompt route.', code: 'PRO_REQUIRED' })
    }
    const providerConfig: ProviderConfig = {
      provider,
      ...(typeof pc.model === 'string' && pc.model.trim() ? { model: pc.model.trim() } : {}),
      ...(typeof pc.apiKey === 'string' && pc.apiKey.trim() ? { apiKey: pc.apiKey.trim() } : {}),
    }

    const sources = body.sources === undefined ? [] : sanitizeSources(body.sources)
    if (!sources) return res.status(400).json({ error: 'Invalid sources.' })
    const citeKeys = Array.isArray(body.citeKeys) ? body.citeKeys.filter((k): k is string => typeof k === 'string').slice(0, 60) : undefined

    const ac = new AbortController()
    res.on('close', () => { if (!res.writableEnded) ac.abort() })

    const result = await runAssist(
      {
        action: body.action,
        text: body.text,
        sources,
        title: typeof body.title === 'string' ? body.title.slice(0, 200) : undefined,
        topic: typeof body.topic === 'string' ? body.topic.slice(0, 500) : undefined,
        citeKeys,
        promptOnly: body.promptOnly === true,
        reply: typeof body.reply === 'string' ? body.reply : undefined,
        provider: providerConfig,
      },
      {},
      ac.signal,
    )
    res.json(result)
  } catch (error) {
    if (error instanceof AssistInputError) return res.status(400).json({ error: error.message })
    if (error instanceof ProviderError) return res.status(error.status).json({ error: error.message, hint: error.hint })
    if (res.headersSent || res.destroyed) return
    // Never log the request body: it may carry a personal API key.
    console.error('AI assist failed', error instanceof Error ? error.message : 'unknown error')
    res.status(500).json({ error: 'The assistant failed. Please try again.' })
  }
})
