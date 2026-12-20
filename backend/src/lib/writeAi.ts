// The writing assistant. Five grounded tasks run through whichever model the person picked.
// With no model connected (or when asked), each returns the prompt to copy into any assistant, and
// the reply pasted back is read exactly as a connected model's would be.
//
// Grounding is enforced here, in code, not just asked for in the prompt: a citation in a reply must
// be one the person supplied, and a tightened paragraph must keep every citation it was given.

import { z } from 'zod'
import { sourcesByKey } from './shared/citations.js'
import type { AiAction, AiResult, ClaimCheck, Source } from './shared/types.js'
import { extractJson, jsonInstruction, validate } from './llm/json.js'
import { createLlm, missingReason, type LlmDeps } from './llm/providers.js'
import { ProviderError, type ProviderConfig } from './llm/types.js'

const MAX_SOURCES_CHARS = 28_000
const MAX_SOURCES = 12
export const MAX_TEXT = 12_000

const TOKEN = /\[@([A-Za-z][\w:.-]*)(?:,[^\]]*)?\]/g

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`)
const keysIn = (text: string) => [...new Set([...text.matchAll(TOKEN)].map((m) => m[1]))]

const GROUNDING = [
  'You are helping a student write in their own voice. Be precise and plain; do not flatter or pad.',
  'Never invent facts, numbers, sources, authors or quotations. Use only what the person gave you.',
  'A citation is written [@citeKey] (optionally [@citeKey, p. 7] with a locator). Cite only sources listed under SOURCES, and copy their keys exactly.',
  'Keep every [@citeKey] and every $math$ span exactly as written, and keep each in the sentence it supports.',
].join(' ')

export class AssistInputError extends Error {}

interface SourceBlock {
  text: string
  keys: string[]
}

function sourceBlock(sources: Source[]): SourceBlock {
  const parts: string[] = []
  const used: string[] = []
  let size = 0
  for (const s of sources) {
    if (!s.citeKey) continue
    const who = s.authors.length ? `, ${s.authors.slice(0, 3).join('; ')}${s.authors.length > 3 ? ' et al.' : ''}` : ''
    const lines = [`[@${s.citeKey}] ${s.title || 'Untitled'}${s.year ? ` (${s.year})` : ''}${who}${s.container ? `. ${s.container}` : ''}`]
    if (s.notes) lines.push(`  Notes: ${clip(s.notes.replace(/\s+/g, ' '), 700)}`)
    const block = lines.join('\n')
    if (size + block.length > MAX_SOURCES_CHARS) break
    size += block.length
    parts.push(block)
    used.push(s.citeKey)
  }
  return { text: parts.length ? parts.join('\n\n') : '(none supplied: do not cite anything)', keys: used }
}

/** The sources the model may see and cite: the ones ticked, or for a claim check the ones the text already cites. */
export function gatherSources(sources: Source[], action: AiAction, text: string, citeKeys?: string[]): SourceBlock {
  const byKey = sourcesByKey(sources)
  let keys = citeKeys?.length ? [...new Set(citeKeys)] : []
  if (!keys.length && action === 'check_claims') {
    keys = keysIn(text)
    // No citations in the paragraph: check it against what the project has on file.
    if (!keys.length) keys = sources.filter((s) => s.citeKey).slice(0, MAX_SOURCES).map((s) => s.citeKey as string)
  }
  return sourceBlock(keys.slice(0, MAX_SOURCES).map((k) => byKey.get(k)).filter((s): s is Source => Boolean(s)))
}

/* ------------------------------------------------------------------- tasks */

const Variations = z.object({ variations: z.array(z.string().min(1)).min(1).max(8) })
const TextReply = z.object({ text: z.string().min(1) })
const Claims = z.object({
  claims: z
    .array(z.object({ sentence: z.string(), status: z.enum(['supported', 'needs_citation', 'mismatch']), reason: z.string(), suggestedCiteKeys: z.array(z.string()).default([]) }))
    .max(60),
})

type Finished = Omit<Extract<AiResult, { mode: 'result' }>, 'mode' | 'action' | 'model'>

interface Prepared {
  system: string
  user: string
  schema: z.ZodType<unknown>
  finish(raw: unknown, ctx: { allowed: Set<string>; input: string }): Finished
}

/** Removes citations the person did not supply. */
export function onlyAllowed(text: string, allowed: Set<string>): { text: string; removed: string[] } {
  const removed: string[] = []
  const out = text.replace(/\s?\[@([A-Za-z][\w:.-]*)((?:,[^\]]*)?)\]/g, (m, key: string) => {
    if (allowed.has(key)) return m
    removed.push(key)
    return ''
  })
  return { text: out.replace(/ {2,}/g, ' ').replace(/ ([.,;:])/g, '$1').trim(), removed: [...new Set(removed)] }
}

const removedNote = (removed: string[]) => (removed.length ? [`Removed citations you did not supply: ${removed.join(', ')}.`] : [])

function prepare(action: AiAction, input: string, sources: SourceBlock, about: string): Prepared {
  switch (action) {
    case 'variations':
      return {
        system: `${GROUNDING} You rewrite one sentence at a time.`,
        user: `Give 3 or 4 different ways to say the sentence below. Keep its meaning and every citation; vary structure and word choice, keep the register academic, and do not add claims.\n\nSENTENCE:\n${input}\n\nReply as {"variations": ["…", "…"]}.`,
        schema: Variations,
        finish: (raw, { input: original, allowed }) => {
          const seen = new Set([original.trim()])
          const warnings: string[] = []
          const variations = (raw as z.infer<typeof Variations>).variations
            .map((v) => {
              const r = onlyAllowed(v.trim(), new Set([...allowed, ...keysIn(original)]))
              warnings.push(...removedNote(r.removed))
              return r.text
            })
            .filter((v) => v && !seen.has(v) && (seen.add(v), true))
            .slice(0, 4)
          if (!variations.length) throw new ProviderError('The model returned only the original sentence.', 'Try again.', 422)
          return { variations, ...(warnings.length ? { warnings: [...new Set(warnings)] } : {}) }
        },
      }
    case 'tighten':
      return {
        system: `${GROUNDING} You edit for clarity and economy.`,
        user: `Tighten the paragraph below: cut filler, fix awkward phrasing, keep the author's voice and meaning, and do not add claims. Every [@citeKey] must stay.\n\nPARAGRAPH:\n${input}\n\nReply as {"text": "the tightened paragraph"}.`,
        schema: TextReply,
        finish: (raw, { input: original, allowed }) => {
          const r = onlyAllowed((raw as z.infer<typeof TextReply>).text.trim(), new Set([...allowed, ...keysIn(original)]))
          const kept = new Set(keysIn(r.text))
          const dropped = keysIn(original).filter((k) => !kept.has(k))
          return {
            text: r.text,
            warnings: [...removedNote(r.removed), ...(dropped.length ? [`The reply dropped these citations, so check it before using it: ${dropped.join(', ')}.`] : [])],
          }
        },
      }
    case 'outline':
      return {
        system: `${GROUNDING} You outline; you do not write the prose.`,
        user: `${about}\n\nBuild a bullet outline (Markdown, up to three levels) for the topic below, drawing on the SOURCES. Under each point, name which source supports it with [@citeKey]. Mark any point no source supports with (needs a source).\n\nTOPIC:\n${input}\n\nSOURCES:\n${sources.text}\n\nReply as {"text": "- point [@key]\\n  - sub-point"}.`,
        schema: TextReply,
        finish: (raw, { allowed }) => {
          const r = onlyAllowed((raw as z.infer<typeof TextReply>).text.trim(), allowed)
          return { text: r.text, warnings: removedNote(r.removed) }
        },
      }
    case 'draft_paragraph':
      return {
        system: `${GROUNDING} You draft prose from an outline. Every claim must trace to the outline or to a source.`,
        user: `${about}\n\nWrite one paragraph (120 to 200 words) from the outline below, using the SOURCES where they apply. Cite with [@citeKey]. Do not add facts that are in neither. Where the outline needs evidence you were not given, write "[needs a source]" instead of guessing.\n\nOUTLINE:\n${input}\n\nSOURCES:\n${sources.text}\n\nReply as {"text": "the paragraph"}.`,
        schema: TextReply,
        finish: (raw, { allowed }) => {
          const r = onlyAllowed((raw as z.infer<typeof TextReply>).text.trim(), allowed)
          return { text: r.text, warnings: removedNote(r.removed) }
        },
      }
    case 'check_claims':
      return {
        system: `${GROUNDING} You are a strict reader checking claims against sources.`,
        user: `${about}\n\nGo through the paragraph below one sentence at a time. For each sentence that makes a factual claim, give a status:\n- "supported": a cited source (or its notes) says this;\n- "needs_citation": plausible, but no supplied source backs it;\n- "mismatch": a source says something different, or the citation does not fit the claim.\nGive a one-sentence reason, and suggestedCiteKeys from SOURCES where one fits. Skip sentences that make no claim.\n\nPARAGRAPH:\n${input}\n\nSOURCES:\n${sources.text}\n\nReply as {"claims": [{"sentence": "…", "status": "supported", "reason": "…", "suggestedCiteKeys": []}]}.`,
        schema: Claims,
        finish: (raw, { allowed }) => {
          const claims: ClaimCheck[] = (raw as z.infer<typeof Claims>).claims.map((c) => ({ ...c, suggestedCiteKeys: c.suggestedCiteKeys.filter((k) => allowed.has(k)) }))
          return { claims }
        },
      }
  }
}

export interface AssistRequest {
  action: AiAction
  text: string
  /** The draft's or project's sources. */
  sources: Source[]
  title?: string
  topic?: string
  citeKeys?: string[]
  promptOnly?: boolean
  /** A reply pasted back after the copy-prompt route. */
  reply?: string
  provider: ProviderConfig
}

/** Runs one task, or returns its prompt for the copy-and-paste route. */
export async function runAssist(request: AssistRequest, deps: LlmDeps = {}, signal?: AbortSignal): Promise<AiResult> {
  const input = request.text.trim()
  if (!input) throw new AssistInputError('Select or write some text first.')
  if (input.length > MAX_TEXT) throw new AssistInputError(`That is too long for one request (the limit is ${MAX_TEXT.toLocaleString('en-US')} characters).`)

  const sources = gatherSources(request.sources, request.action, input, request.citeKeys)
  const about = [request.title && `The piece is titled: ${request.title}.`, request.topic && `Its topic: ${request.topic}.`].filter(Boolean).join(' ') || 'Write for a general academic reader.'
  const task = prepare(request.action, input, sources, about)
  // A text may already cite sources the person did not tick; those stay valid in the reply.
  const allowed = new Set([...sources.keys, ...keysIn(input)].filter((k) => request.sources.some((s) => s.citeKey === k)))
  const system = `${task.system}${jsonInstruction(task.schema)}`

  if (request.reply !== undefined) {
    const raw = validate(task.schema, extractJson(request.reply))
    return { mode: 'result', action: request.action, model: 'pasted reply', ...task.finish(raw, { allowed, input }) }
  }

  const missing = missingReason(request.provider, deps)
  if (request.promptOnly || missing) return { mode: 'prompt', action: request.action, system, user: task.user, reason: request.promptOnly ? null : missing }

  const llm = createLlm(request.provider, deps)
  const reply = await llm.generate({ system, prompt: task.user, json: true, signal })
  const raw = validate(task.schema, extractJson(reply.text))
  return { mode: 'result', action: request.action, model: reply.model || llm.label, ...task.finish(raw, { allowed, input }) }
}

