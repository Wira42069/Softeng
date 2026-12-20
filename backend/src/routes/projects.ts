import { Router, type Response } from 'express'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { requireUser, userOf } from '../lib/guards.js'
import { sanitizeSources } from '../lib/sources.js'
import { draftLimitBody, draftSummarySelect, freeLimitReached, toSummary } from '../lib/draftFields.js'
import { isCitationStyle } from '../lib/shared/types.js'

// Multi-chapter projects, mounted at /api. A project owns an ordered list of drafts (chapters) and one
// shared source list. Standalone drafts (projectId = null) are untouched by anything here.
export const projectsRouter = Router()

const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

const chapterOrder = [{ order: 'asc' as const }, { createdAt: 'asc' as const }]

function fail(res: Response, error: unknown, what: string) {
  console.error(`${what} failed`, error)
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return res.status(404).json({ error: 'Not found.' })
  return res.status(500).json({ error: 'An unexpected error occurred. Please try again.' })
}

async function ownProject(id: string, userId: string) {
  return prisma.project.findFirst({ where: { id, userId } })
}

async function projectWithChapters(id: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id, userId },
    include: { drafts: { orderBy: chapterOrder, select: draftSummarySelect } },
  })
  if (!project) return null
  const { drafts, ...rest } = project
  const chapters = drafts.map(toSummary)
  return { ...rest, drafts: chapters, wordCount: chapters.reduce((n, c) => n + c.wordCount, 0) }
}

projectsRouter.get('/projects', requireUser, async (_req, res) => {
  try {
    const projects = await prisma.project.findMany({
      where: { userId: userOf(res).id },
      orderBy: { updatedAt: 'desc' },
      include: { drafts: { orderBy: chapterOrder, select: draftSummarySelect } },
    })
    res.json(
      projects.map(({ drafts, sources: _sources, ...p }) => {
        const chapters = drafts.map(toSummary)
        const latest = chapters.reduce((t, c) => Math.max(t, c.updatedAt.getTime()), p.updatedAt.getTime())
        return {
          ...p,
          updatedAt: new Date(latest),
          chapterCount: chapters.length,
          wordCount: chapters.reduce((n, c) => n + c.wordCount, 0),
          firstChapterId: chapters[0]?.id ?? null,
        }
      }).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    )
  } catch (error) {
    fail(res, error, 'Listing projects')
  }
})

projectsRouter.post('/projects', requireUser, async (req, res) => {
  try {
    const user = userOf(res)
    const title = clip(req.body?.title, 200) || 'Untitled Project'
    const description = clip(req.body?.description, 2000) || null
    const citationStyle = isCitationStyle(req.body?.citationStyle) ? req.body.citationStyle : 'apa'
    const withChapter = req.body?.chapter !== false

    if (withChapter && (await freeLimitReached(user))) return res.status(403).json(draftLimitBody)

    const project = await prisma.project.create({
      data: {
        title,
        description,
        citationStyle,
        userId: user.id,
        ...(withChapter
          ? {
              drafts: {
                create: {
                  title: 'Chapter 1',
                  chapterLabel: 'Chapter 1',
                  content: { type: 'doc', content: [] },
                  order: 0,
                  citationStyle,
                  userId: user.id,
                },
              },
            }
          : {}),
      },
    })
    res.status(201).json(await projectWithChapters(project.id, user.id))
  } catch (error) {
    fail(res, error, 'Creating a project')
  }
})

projectsRouter.get('/projects/:id', requireUser, async (req, res) => {
  try {
    const project = await projectWithChapters(String(req.params.id), userOf(res).id)
    if (!project) return res.status(404).json({ error: 'Project not found' })
    res.json(project)
  } catch (error) {
    fail(res, error, 'Loading a project')
  }
})

projectsRouter.patch('/projects/:id', requireUser, async (req, res) => {
  try {
    const user = userOf(res)
    const existing = await ownProject(String(req.params.id), user.id)
    if (!existing) return res.status(404).json({ error: 'Project not found' })

    const b = req.body ?? {}
    const data: Prisma.ProjectUpdateInput = {}
    if (b.title !== undefined) data.title = clip(b.title, 200) || 'Untitled Project'
    if (b.description !== undefined) data.description = clip(b.description, 2000) || null
    if (b.starred !== undefined) data.starred = Boolean(b.starred)
    if (b.citationStyle !== undefined) {
      if (!isCitationStyle(b.citationStyle)) return res.status(400).json({ error: 'Invalid citation style.' })
      data.citationStyle = b.citationStyle
    }
    await prisma.project.update({ where: { id: existing.id }, data })
    res.json(await projectWithChapters(existing.id, user.id))
  } catch (error) {
    fail(res, error, 'Updating a project')
  }
})

// The shared source list. Every chapter reads and cites from it.
projectsRouter.put('/projects/:id/sources', requireUser, async (req, res) => {
  try {
    const sources = sanitizeSources(req.body?.sources)
    if (!sources) return res.status(400).json({ error: 'Invalid sources.' })
    const project = await ownProject(String(req.params.id), userOf(res).id)
    if (!project) return res.status(404).json({ error: 'Project not found' })
    // updatedAt is left alone, as for a draft's sources, so it never disturbs sorting or conflict checks.
    await prisma.project.update({ where: { id: project.id }, data: { sources: sources as unknown as Prisma.InputJsonValue, updatedAt: project.updatedAt } })
    res.json({ sources })
  } catch (error) {
    fail(res, error, 'Saving project sources')
  }
})

projectsRouter.post('/projects/:id/chapters', requireUser, async (req, res) => {
  try {
    const user = userOf(res)
    const project = await ownProject(String(req.params.id), user.id)
    if (!project) return res.status(404).json({ error: 'Project not found' })
    if (await freeLimitReached(user)) return res.status(403).json(draftLimitBody)

    const last = await prisma.draft.aggregate({ where: { projectId: project.id }, _max: { order: true }, _count: true })
    const next = last._count === 0 ? 0 : (last._max.order ?? -1) + 1
    const label = clip(req.body?.chapterLabel, 60) || `Chapter ${next + 1}`
    const draft = await prisma.draft.create({
      data: {
        title: clip(req.body?.title, 200) || label,
        chapterLabel: label,
        content: { type: 'doc', content: [] },
        order: next,
        citationStyle: project.citationStyle,
        projectId: project.id,
        userId: user.id,
      },
      select: draftSummarySelect,
    })
    res.status(201).json(toSummary(draft))
  } catch (error) {
    fail(res, error, 'Adding a chapter')
  }
})

// Persist drag-and-drop order. The ids must be exactly the project's chapters.
projectsRouter.put('/projects/:id/chapters/reorder', requireUser, async (req, res) => {
  try {
    const user = userOf(res)
    const project = await ownProject(String(req.params.id), user.id)
    if (!project) return res.status(404).json({ error: 'Project not found' })

    const ids: unknown = req.body?.ids
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return res.status(400).json({ error: 'Send the chapter ids in the new order.' })
    const chapters = await prisma.draft.findMany({ where: { projectId: project.id }, select: { id: true, updatedAt: true } })
    const known = new Map(chapters.map((c) => [c.id, c.updatedAt]))
    if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      return res.status(400).json({ error: 'The list does not match this project’s chapters.' })
    }
    // updatedAt is kept, so a chapter that is open in another tab does not report a conflict.
    await prisma.$transaction(ids.map((id: string, order) => prisma.draft.update({ where: { id }, data: { order, updatedAt: known.get(id) } })))
    res.json(await projectWithChapters(project.id, user.id))
  } catch (error) {
    fail(res, error, 'Reordering chapters')
  }
})

projectsRouter.delete('/projects/:id', requireUser, async (req, res) => {
  try {
    const project = await ownProject(String(req.params.id), userOf(res).id)
    if (!project) return res.status(404).json({ error: 'Project not found' })
    await prisma.project.delete({ where: { id: project.id } }) // chapters cascade
    res.status(204).send()
  } catch (error) {
    fail(res, error, 'Deleting a project')
  }
})
