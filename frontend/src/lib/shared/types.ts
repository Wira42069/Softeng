// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.
// SHARED SOURCE OF TRUTH. This directory is mirrored into frontend/src/lib/shared/ by
// `node scripts/sync-shared.mjs` (run from the repo root). Edit it here, then sync.
// Pure TypeScript only: no Node, no DOM, no React, so both sides can import it.

export const WORKFLOW_STAGES = ['topic', 'outline', 'draft', 'editing', 'reflection', 'export'] as const
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number]

export const CITATION_STYLES = ['apa', 'ieee', 'mla'] as const
export type CitationStyle = (typeof CITATION_STYLES)[number]

export const CITATION_STYLE_INFO: Record<CitationStyle, { label: string; listTitle: string }> = {
  apa: { label: 'APA 7', listTitle: 'References' },
  ieee: { label: 'IEEE', listTitle: 'References' },
  mla: { label: 'MLA 9', listTitle: 'Works Cited' },
}

export function isCitationStyle(value: unknown): value is CitationStyle {
  return typeof value === 'string' && (CITATION_STYLES as readonly string[]).includes(value)
}

export function isWorkflowStage(value: unknown): value is WorkflowStage {
  return typeof value === 'string' && (WORKFLOW_STAGES as readonly string[]).includes(value)
}

/** A citation source, stored as JSON on a Draft (standalone) or a Project (multi-chapter). */
export interface Source {
  id: string
  /** Stable key a `citation` node points at. Older sources get one assigned on first load. */
  citeKey?: string
  authors: string[] // each as "Family, Given"
  title: string
  year: string
  container: string // journal, website or publisher
  url: string
  doi: string
  notes?: string
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export interface TipTapMark {
  type: string
  attrs?: Record<string, JsonValue>
}

export interface TipTapNode {
  type: string
  attrs?: Record<string, unknown>
  content?: TipTapNode[]
  marks?: TipTapMark[]
  text?: string
}

export interface TipTapDoc {
  type: 'doc'
  content: TipTapNode[]
}

/** The inline citation node: `{ type: 'citation', attrs: { citeKey, locator? } }`. */
export interface CitationAttrs {
  citeKey: string
  /** "p. 7", "§3.2", "Eq. 4": where in the source the claim comes from. */
  locator?: string
}

export interface SentenceVariation {
  id: string
  text: string
}

export interface SentenceItem {
  id: string
  text: string
  variations?: SentenceVariation[]
  paragraphIndex: number
  sentenceIndex: number
}

export interface OutlineItem {
  id: string
  title: string
  level: number
  blockIndex: number
}

export interface ParagraphWorkspaceItem {
  id: string
  headingId: string
  title: string
  level: number
  text: string
  sentences: SentenceItem[]
  wordCount: number
  lengthStatus: 'too-short' | 'optimal' | 'too-long'
}

/* ------------------------------------------------------------------ AI */

export const AI_ACTIONS = ['variations', 'tighten', 'outline', 'draft_paragraph', 'check_claims'] as const
export type AiAction = (typeof AI_ACTIONS)[number]

export const AI_ACTION_INFO: Record<AiAction, { label: string; describes: string; input: string }> = {
  variations: { label: 'Variations', describes: 'Three or four ways to say one sentence, in your voice.', input: 'The sentence to rework' },
  tighten: { label: 'Tighten', describes: 'Shorter and clearer, with every citation kept.', input: 'The paragraph to tighten' },
  outline: { label: 'Outline', describes: 'A bullet outline built from the sources you tick.', input: 'The topic or section to outline' },
  draft_paragraph: { label: 'Draft paragraph', describes: 'Prose from your outline. It cites only what you supply.', input: 'Your outline or bullet points' },
  check_claims: { label: 'Check claims', describes: 'Marks each sentence as supported, needing a citation, or at odds with the sources.', input: 'The paragraph to check' },
}

export const AI_PROVIDERS = ['none', 'groq', 'anthropic', 'gemini', 'claude-cli', 'agy-cli'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

export interface ClaimCheck {
  sentence: string
  status: 'supported' | 'needs_citation' | 'mismatch'
  reason: string
  suggestedCiteKeys: string[]
}

export type AiResult =
  | { mode: 'prompt'; action: AiAction; system: string; user: string; reason: string | null }
  | { mode: 'result'; action: AiAction; model: string; variations?: string[]; text?: string; claims?: ClaimCheck[]; warnings?: string[] }

export const emptyDoc = (): TipTapDoc => ({ type: 'doc', content: [] })
