import { Router, type Response } from 'express'
import { prisma } from '../lib/prisma.js'
import { requireUser, userOf } from '../lib/guards.js'
import { asDoc } from '../lib/draftFields.js'
import { exportDraftBibtex, exportDraftLatex, exportDraftMarkdown, exportProjectLatexKit, exportProjectMarkdownKit, fileSlug, type ExportDraft } from '../lib/exports.js'
import { sanitizeSources } from '../lib/sources.js'
import { zip } from '../lib/zip.js'
import { isCitationStyle, type CitationStyle, type Source } from '../lib/shared/types.js'
import type { CitationMode } from '../lib/shared/convert.js'

// Markdown, LaTeX and BibTeX downloads, mounted at /api/exports. DOCX and PDF stay in the browser.
export const exportsRouter = Router()

const MODES: readonly CitationMode[] = ['text', 'pandoc', 'wiki']

function styleFrom(query: unknown, fallback: string): CitationStyle {
  if (isCitationStyle(query)) return query
  return isCitationStyle(fallback) ? fallback : 'apa'
}

function modeFrom(query: unknown, fallback: CitationMode): CitationMode {
  return typeof query === 'string' && (MODES as readonly string[]).includes(query) ? (query as CitationMode) : fallback
}

const sourcesOf = (json: unknown): Source[] => sanitizeSources(json) ?? []

function send(res: Response, name: string, type: string, body: string | Uint8Array) {
  res.setHeader('Content-Type', type)
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
  res.setHeader('Cache-Control', 'no-store')
  res.send(typeof body === 'string' ? body : Buffer.from(body))
}

// A chapter reads the sources of its project; a standalone draft reads its own.
async function loadDraft(id: string, userId: string) {
  const draft = await prisma.draft.findFirst({ where: { id, userId }, include: { project: { select: { sources: true, citationStyle: true } } } })
  if (!draft) return null
  const exportDraft: ExportDraft = { title: draft.title, chapterLabel: draft.chapterLabel, content: asDoc(draft.content) }
  return {
    draft: exportDraft,
    sources: sourcesOf(draft.project ? draft.project.sources : draft.sources),
    style: draft.project?.citationStyle ?? draft.citationStyle,
  }
}

function fail(res: Response, error: unknown, what: string) {
  console.error(`${what} failed`, error)
  res.status(500).json({ error: 'The export failed. Please try again.' })
}

exportsRouter.get('/exports/drafts/:id/markdown', requireUser, async (req, res) => {
  try {
    const found = await loadDraft(String(req.params.id), userOf(res).id)
    if (!found) return res.status(404).json({ error: 'Draft not found' })
    const mode = modeFrom(req.query.mode, 'text')
    const md = exportDraftMarkdown(found.draft, found.sources, styleFrom(req.query.style, found.style), mode)
    send(res, `${fileSlug(found.draft.title)}${mode === 'text' ? '' : `-${mode}`}.md`, 'text/markdown; charset=utf-8', md)
  } catch (error) {
    fail(res, error, 'Markdown export')
  }
})

exportsRouter.get('/exports/drafts/:id/latex', requireUser, async (req, res) => {
  try {
    const found = await loadDraft(String(req.params.id), userOf(res).id)
    if (!found) return res.status(404).json({ error: 'Draft not found' })
    const { tex, missing } = exportDraftLatex(found.draft, found.sources, styleFrom(req.query.style, found.style))
    if (missing.length) res.setHeader('X-Missing-Citations', missing.join(','))
    send(res, `${fileSlug(found.draft.title)}.tex`, 'application/x-tex; charset=utf-8', tex)
  } catch (error) {
    fail(res, error, 'LaTeX export')
  }
})

exportsRouter.get('/exports/drafts/:id/bibtex', requireUser, async (req, res) => {
  try {
    const found = await loadDraft(String(req.params.id), userOf(res).id)
    if (!found) return res.status(404).json({ error: 'Draft not found' })
    send(res, `${fileSlug(found.draft.title)}.bib`, 'application/x-bibtex; charset=utf-8', exportDraftBibtex(found.draft, found.sources))
  } catch (error) {
    fail(res, error, 'BibTeX export')
  }
})

async function loadProject(id: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id, userId },
    include: { drafts: { orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] } },
  })
  if (!project) return null
  const drafts: ExportDraft[] = project.drafts.map((d) => ({ title: d.title, chapterLabel: d.chapterLabel, content: asDoc(d.content) }))
  return { project, drafts, sources: sourcesOf(project.sources) }
}

exportsRouter.get('/exports/projects/:id/latex-kit', requireUser, async (req, res) => {
  try {
    const found = await loadProject(String(req.params.id), userOf(res).id)
    if (!found) return res.status(404).json({ error: 'Project not found' })
    const style = styleFrom(req.query.style, found.project.citationStyle)
    const kit = exportProjectLatexKit(found.project, found.drafts, found.sources, style)
    res.setHeader('X-Missing-Citations', kit.verification.missing.join(','))
    send(res, `${fileSlug(found.project.title)}-latex.zip`, 'application/zip', zip(kit.entries))
  } catch (error) {
    fail(res, error, 'LaTeX kit export')
  }
})

exportsRouter.get('/exports/projects/:id/markdown-kit', requireUser, async (req, res) => {
  try {
    const found = await loadProject(String(req.params.id), userOf(res).id)
    if (!found) return res.status(404).json({ error: 'Project not found' })
    const style = styleFrom(req.query.style, found.project.citationStyle)
    const entries = exportProjectMarkdownKit(found.project, found.drafts, found.sources, style, modeFrom(req.query.mode, 'pandoc'))
    send(res, `${fileSlug(found.project.title)}-markdown.zip`, 'application/zip', zip(entries))
  } catch (error) {
    fail(res, error, 'Markdown kit export')
  }
})
