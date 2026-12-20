// Route-level checks with the database and sign-in replaced by fakes: they cover who may call what,
// how input is validated, and what comes back. They cannot say anything about real SQL.
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express from 'express'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  draft: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), aggregate: vi.fn() },
  project: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock('../src/lib/prisma.js', () => ({ prisma: db }))
vi.mock('../src/lib/currentUser.js', () => ({
  getCurrentUser: vi.fn(async (req: express.Request) => {
    const who = req.headers['x-test-user']
    if (typeof who !== 'string') return null
    return { id: who, name: who, email: `${who}@example.test`, isPro: who === 'pro', isAdmin: false }
  }),
}))

import { aiRouter } from '../src/routes/ai.js'
import { exportsRouter } from '../src/routes/exports.js'
import { projectsRouter } from '../src/routes/projects.js'
import { unzip } from '../src/lib/zip.js'

let server: Server
let base = ''
const realFetch = globalThis.fetch

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api', projectsRouter)
  app.use('/api', aiRouter)
  app.use('/api', exportsRouter)
  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
})

afterAll(() => new Promise<void>((resolve) => { server.close(() => resolve()) }))

beforeEach(() => {
  vi.clearAllMocks()
  globalThis.fetch = realFetch
})

const call = (path: string, user: string | null, init: RequestInit & { json?: unknown } = {}) =>
  realFetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  })

const source = (id: string, family: string, year: string, citeKey: string) => ({ id, citeKey, authors: [`${family}, A`], title: `Work ${id}`, year, container: 'Journal', url: '', doi: '' })
const para = (...keys: string[]) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See ' }, ...keys.map((k) => ({ type: 'citation', attrs: { citeKey: k } })), { type: 'text', text: '.' }] }] })

describe('POST /ai/assist', () => {
  const body = { action: 'tighten', text: 'It is the case that tools help.', sources: [] }

  it('needs a signed-in user', async () => {
    expect((await call('/ai/assist', null, { json: body })).status).toBe(401)
  })

  it('keeps the hosted model Pro-only', async () => {
    const res = await call('/ai/assist', 'free', { json: { ...body, providerConfig: { provider: 'groq' } } })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('PRO_REQUIRED')
  })

  it('gives Pro the hosted model (a prompt back here, since this test server has no Groq key)', async () => {
    const saved = process.env.GROQ_API_KEY
    delete process.env.GROQ_API_KEY
    const res = await call('/ai/assist', 'pro', { json: { ...body, providerConfig: { provider: 'groq' } } })
    if (saved !== undefined) process.env.GROQ_API_KEY = saved
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out.mode).toBe('prompt')
    expect(out.reason).toMatch(/not configured/)
  })

  it('lets a free user run on their own Claude key', async () => {
    const seen: string[] = []
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith('https://api.anthropic.com')) {
        seen.push((init?.headers as Record<string, string>)['x-api-key'])
        return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"text":"Tools help."}' }], model: 'claude-test' }), { status: 200 })
      }
      return realFetch(url, init)
    }) as typeof fetch
    const res = await call('/ai/assist', 'free', { json: { ...body, providerConfig: { provider: 'anthropic', apiKey: 'sk-mine' } } })
    expect(res.status).toBe(200)
    const out = await res.json()
    expect(out).toMatchObject({ mode: 'result', text: 'Tools help.', model: 'claude-test' })
    expect(seen).toEqual(['sk-mine'])
    expect(JSON.stringify(out)).not.toContain('sk-mine')
  })

  it('answers a rejected personal key with the provider status and a hint', async () => {
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) =>
      String(url).startsWith('https://api.anthropic.com') ? new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }) : realFetch(url, init)) as typeof fetch
    const res = await call('/ai/assist', 'free', { json: { ...body, providerConfig: { provider: 'anthropic', apiKey: 'nope' } } })
    expect(res.status).toBe(401)
    expect((await res.json()).hint).toMatch(/AI settings/)
  })

  it('works with no model at all: returns the prompt to copy', async () => {
    const res = await call('/ai/assist', 'free', { json: { ...body, providerConfig: { provider: 'none' } } })
    expect(res.status).toBe(200)
    expect((await res.json()).mode).toBe('prompt')
  })

  it('turns a local CLI into a prompt where CLIs are disabled', async () => {
    const prev = { env: process.env.NODE_ENV, flag: process.env.ENABLE_LOCAL_CLI_AI }
    process.env.NODE_ENV = 'production'
    delete process.env.ENABLE_LOCAL_CLI_AI
    const res = await call('/ai/assist', 'free', { json: { ...body, providerConfig: { provider: 'claude-cli' } } })
    process.env.NODE_ENV = prev.env
    if (prev.flag !== undefined) process.env.ENABLE_LOCAL_CLI_AI = prev.flag
    const out = await res.json()
    expect(out.mode).toBe('prompt')
    expect(out.reason).toMatch(/turned off/)
  })

  it('validates the request', async () => {
    expect((await call('/ai/assist', 'free', { json: { ...body, action: 'nope' } })).status).toBe(400)
    expect((await call('/ai/assist', 'free', { json: { action: 'tighten' } })).status).toBe(400)
    expect((await call('/ai/assist', 'free', { json: { ...body, text: '   ' } })).status).toBe(400)
    expect((await call('/ai/assist', 'free', { json: { ...body, sources: 'x' } })).status).toBe(400)
  })

  it('reports capabilities', async () => {
    const res = await call('/ai/capabilities', 'free')
    expect(res.status).toBe(200)
    expect(Object.keys(await res.json()).sort()).toEqual(['detectedClis', 'groqAvailable', 'localCliEnabled'])
    expect((await call('/ai/capabilities', null)).status).toBe(401)
  })
})

describe('projects', () => {
  it('stops a free user at the draft limit when creating a project with a first chapter', async () => {
    db.draft.count.mockResolvedValue(5)
    const res = await call('/projects', 'free', { json: { title: 'Thesis' } })
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('DRAFT_LIMIT')
    expect(db.project.create).not.toHaveBeenCalled()
  })

  it('creates a project with a first chapter for a Pro user', async () => {
    db.project.create.mockResolvedValue({ id: 'p1' })
    db.project.findFirst.mockResolvedValue({ id: 'p1', title: 'Thesis', userId: 'pro', sources: [], drafts: [{ id: 'd1', title: 'Chapter 1', updatedAt: new Date(), createdAt: new Date(), order: 0, content: para() }] })
    const res = await call('/projects', 'pro', { json: { title: '  Thesis  ', citationStyle: 'ieee' } })
    expect(res.status).toBe(201)
    const data = db.project.create.mock.calls[0][0].data
    expect(data).toMatchObject({ title: 'Thesis', citationStyle: 'ieee', userId: 'pro' })
    expect(data.drafts.create).toMatchObject({ order: 0, userId: 'pro', citationStyle: 'ieee' })
    expect((await res.json()).drafts).toHaveLength(1)
  })

  it("never reveals another person's project", async () => {
    db.project.findFirst.mockResolvedValue(null)
    expect((await call('/projects/p9', 'free')).status).toBe(404)
    expect(db.project.findFirst.mock.calls[0][0].where).toEqual({ id: 'p9', userId: 'free' })
  })

  it('rejects a reorder that is not exactly the chapters of the project', async () => {
    db.project.findFirst.mockResolvedValue({ id: 'p1', userId: 'pro', updatedAt: new Date() })
    db.draft.findMany.mockResolvedValue([{ id: 'a', updatedAt: new Date() }, { id: 'b', updatedAt: new Date() }])
    for (const ids of [['a'], ['a', 'a'], ['a', 'zzz'], 'nope']) {
      const res = await call('/projects/p1/chapters/reorder', 'pro', { method: 'PUT', json: { ids } })
      expect(res.status).toBe(400)
    }
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('stores sources with citeKeys assigned', async () => {
    db.project.findFirst.mockResolvedValue({ id: 'p1', userId: 'pro', updatedAt: new Date(0) })
    db.project.update.mockResolvedValue({})
    const res = await call('/projects/p1/sources', 'pro', { method: 'PUT', json: { sources: [{ id: 's', authors: ['Smith, J'], title: 'A', year: '2024' }] } })
    expect(res.status).toBe(200)
    expect((await res.json()).sources[0].citeKey).toBe('smith2024')
    expect(db.project.update.mock.calls[0][0].data.updatedAt).toEqual(new Date(0))
  })

  it('rejects an out-of-range citation style', async () => {
    db.project.findFirst.mockResolvedValue({ id: 'p1', userId: 'pro' })
    expect((await call('/projects/p1', 'pro', { method: 'PATCH', json: { citationStyle: 'chicago' } })).status).toBe(400)
  })
})

describe('exports', () => {
  const smith = source('1', 'Smith', '2024', 'smith2024')
  const wong = source('2', 'Wong', '2021', 'wong2021')
  const chapter = (id: string, title: string, keys: string[], extra = {}) => ({ id, title, chapterLabel: null, content: para(...keys), sources: [], citationStyle: 'apa', project: null, ...extra })

  it('needs sign-in and an owned draft', async () => {
    expect((await call('/exports/drafts/d1/latex', null)).status).toBe(401)
    db.draft.findFirst.mockResolvedValue(null)
    expect((await call('/exports/drafts/d1/latex', 'free')).status).toBe(404)
    expect(db.draft.findFirst.mock.calls[0][0].where).toEqual({ id: 'd1', userId: 'free' })
  })

  it('a standalone draft uses its own sources and style', async () => {
    db.draft.findFirst.mockResolvedValue(chapter('d1', 'My Essay', ['smith2024'], { sources: [smith] }))
    const md = await call('/exports/drafts/d1/markdown?mode=text', 'free')
    expect(md.status).toBe(200)
    expect(md.headers.get('content-disposition')).toContain('my-essay.md')
    const text = await md.text()
    expect(text).toContain('(Smith, 2024)')
    expect(text).toContain('## References')

    const tex = await call('/exports/drafts/d1/latex', 'free')
    expect(tex.headers.get('content-disposition')).toContain('my-essay.tex')
    expect(await tex.text()).toContain('\\cite{smith2024}')

    const bib = await call('/exports/drafts/d1/bibtex', 'free')
    expect(await bib.text()).toContain('smith2024')
  })

  it('a chapter reads the project sources and style, and ?style= overrides', async () => {
    db.draft.findFirst.mockResolvedValue(chapter('d2', 'Ch', ['wong2021'], { project: { sources: [smith, wong], citationStyle: 'ieee' } }))
    expect(await (await call('/exports/drafts/d2/markdown', 'free')).text()).toContain('[1]')
    expect(await (await call('/exports/drafts/d2/markdown?style=mla', 'free')).text()).toContain('(Wong)')
  })

  it('serves the LaTeX kit as a zip with the missing citations in a header', async () => {
    db.project.findFirst.mockResolvedValue({
      id: 'p1',
      title: 'My Thesis',
      citationStyle: 'apa',
      sources: [smith],
      drafts: [chapter('a', 'One', ['smith2024']), chapter('b', 'Two', ['ghost1'])],
    })
    const res = await call('/exports/projects/p1/latex-kit', 'pro')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/zip')
    expect(res.headers.get('x-missing-citations')).toBe('ghost1')
    const files = unzip(new Uint8Array(await res.arrayBuffer()))
    expect([...files.keys()]).toContain('chapters/02_two.tex')
    expect(new TextDecoder().decode(files.get('references.bib'))).toContain('smith2024')
  })

  it('serves the Markdown kit', async () => {
    db.project.findFirst.mockResolvedValue({ id: 'p1', title: 'T', citationStyle: 'apa', sources: [smith], drafts: [chapter('a', 'One', ['smith2024'])] })
    const files = unzip(new Uint8Array(await (await call('/exports/projects/p1/markdown-kit?mode=pandoc', 'pro')).arrayBuffer()))
    expect([...files.keys()]).toEqual(['01 - One.md', 'references.bib', 'README.txt'])
  })
})
