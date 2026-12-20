import type { CitationStyle, Source, TipTapDoc, WorkflowStage } from './lib/shared/types'

// The document model (TipTap JSON), sentences, outline and workflow stage are defined once, in the
// code the backend shares with the browser (see lib/shared/types.ts).
export type {
  JsonValue,
  OutlineItem,
  ParagraphWorkspaceItem,
  SentenceItem,
  SentenceVariation,
  TipTapDoc,
  TipTapNode,
  WorkflowStage,
} from './lib/shared/types'

export type EditorMode = 'production' | 'editing' | 'preview'

export type SaveStatus =
  | 'saved'
  | 'saving'
  | 'unsaved'
  | 'conflict'
  | 'error'

export interface DraftSummary {
  id: string
  title: string
  topic?: string | null
  deadline?: string | null
  starred: boolean
  createdAt: string
  updatedAt: string
  wordCount: number
  // Set when this draft is a chapter of a multi-chapter project. Standalone drafts have projectId null.
  projectId?: string | null
  order?: number
  chapterLabel?: string | null
  targetWords?: number | null
  stage?: WorkflowStage
  citationStyle?: CitationStyle
}

export interface DraftDetail extends DraftSummary {
  content: TipTapDoc | null
  sources?: Source[] | null
}

export interface ProjectSummary {
  id: string
  title: string
  description?: string | null
  citationStyle: CitationStyle
  starred: boolean
  createdAt: string
  updatedAt: string
  chapterCount: number
  wordCount: number
  firstChapterId: string | null
}

// A project with its shared source list and its chapters, in order.
export interface ProjectDetail {
  id: string
  title: string
  description?: string | null
  citationStyle: CitationStyle
  starred: boolean
  createdAt: string
  updatedAt: string
  sources: Source[]
  drafts: DraftSummary[]
  wordCount: number
}

export interface VersionSummary {
  id: string
  createdAt: string
  label?: string | null
}

export interface PreviewBlock {
  id: string
  type: 'heading' | 'paragraph' | 'list'
  level: number
  text: string
}
