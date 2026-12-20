import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookMarked, ChevronDown, Download, History, Menu, MessageSquare, Settings2, Sparkles } from 'lucide-react'


import AdSlot from '../components/AdSlot'
import AiPanel from '../components/AiPanel'
import AiProviderSettings from '../components/AiProviderSettings'
import ChapterRail, { type ChapterPatch } from '../components/ChapterRail'
import EditorPanel from '../components/EditorPanel'
import ErrorBoundary from '../components/ErrorBoundary'
import FeedbackDialog from '../components/FeedbackDialog'
import Sidebar from '../components/Sidebar'
import SourcesPanel from '../components/SourcesPanel'
import UpgradePrompt from '../components/UpgradePrompt'
import VersionsPanel from '../components/VersionsPanel'

import { api } from '../lib/api'
import { runAssist, useAiSettings, usesPersonalModel } from '../lib/aiProvider'
import { errorCode, errorMessage, useMe } from '../lib/me'
import {
  ensureCiteKeys,
  escapeHtml,
  loadCitationStyle,
  referencesHtmlFor,
  saveCitationStyle,
  type CitationStyle,
  type Source,
} from '../lib/citations'
import {
  addOutlineHeading,
  citationCounts,
  countWords,
  docToExportText,
  deleteOutlineBlock,
  docToHtml,
  extractOutline,
  getParagraphWorkspaces,
  moveOutlineBlock,
  normalizeDoc,
  renameOutlineHeading,
  updateParagraphSentences,
  emptyDoc,
  serializeDoc,
  countCharacters,
  ensureParagraphWorkspaces,
  makeSentenceVariations,
} from '../lib/document'

import type { AiAction } from '../lib/shared/types'
import type {
  DraftDetail,
  DraftSummary,
  ProjectDetail,
  SaveStatus,
  SentenceItem,
  TipTapDoc,
  EditorMode,
  WorkflowStage,
} from '../types'

type PendingAction =
  | { type: 'select'; draftId: string }
  | { type: 'create' }

type ExportFormat = 'docx' | 'pdf' | 'txt' | 'copy' | 'md-text' | 'md-pandoc' | 'md-wiki' | 'tex' | 'bib' | 'kit-tex' | 'kit-md'

export default function Dashboard() {
  const { draftId } = useParams<{ draftId: string }>()
  const navigate = useNavigate()

  const [activeSentence, setActiveSentence] = useState<SentenceItem | null>(null)
  const [activeParagraphId, setActiveParagraphId] = useState<string | null>(null)
  const [content, setContent] = useState<TipTapDoc>(emptyDoc)
  const [draft, setDraft] = useState<DraftDetail | null>(null)
  const [mode, setMode] = useState<EditorMode>('production')
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [savedContentKey, setSavedContentKey] = useState(serializeDoc(emptyDoc))
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [sidebarWidth, setSidebarWidth] = useState(320)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [showVersions, setShowVersions] = useState(false)
  const [title, setTitle] = useState('Untitled Draft')
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [workflowStage, setWorkflowStage] = useState<WorkflowStage>('draft')
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(() => localStorage.getItem('flowdraft-onboarded') !== 'true')
  const [focusMode, setFocusMode] = useState(false)
  const [sentenceVariations, setSentenceVariations] = useState<
    Record<string, string[]>
  >({})

  // Plan, upgrade prompts, feedback and citations
  const { me } = useMe()
  // Which model the assistant runs on (chosen per browser).
  const aiSettings = useAiSettings()
  // Free users are locked out of the hosted model only: their own Claude/Gemini key or CLI unlocks AI.
  const isPro = me?.plan === 'pro'
  const aiLocked = me !== null && !isPro && !usesPersonalModel(aiSettings)
  const [upgradeReason, setUpgradeReason] = useState<string | null>(null)
  const [showFeedback, setShowFeedback] = useState(false)
  const [notice, setNotice] = useState('')
  const [sources, setSources] = useState<Source[]>([])
  const [citationStyle, setCitationStyle] = useState<CitationStyle>(loadCitationStyle)
  const [showSources, setShowSources] = useState(false)
  const [sourcesStatus, setSourcesStatus] = useState<'saved' | 'saving' | 'error'>('saved')
  const sourcesDirtyRef = useRef(false)

  // Multi-chapter projects: set when the open draft is a chapter of one. Its sources and citation
  // style belong to the project and are shared by every chapter.
  const [project, setProject] = useState<ProjectDetail | null>(null)
  const [projectBusy, setProjectBusy] = useState(false)
  const [focusSourceKey, setFocusSourceKey] = useState<string | null>(null)
  const loadSeq = useRef(0)

  // The writing assistant.
  const [showAssistant, setShowAssistant] = useState(false)
  const [showAiSettings, setShowAiSettings] = useState(false)

  const selectedDraftId = draft?.id ?? null
  const contentKey = serializeDoc(content)
  const contentDirty = Boolean(selectedDraftId) && contentKey !== savedContentKey
  const titleDirty = draft !== null && title.trim() !== draft.title
  const isDirty = contentDirty || titleDirty
  const wordCount = countWords(content)
  const characterCount = countCharacters(content)
  const outlineItems = extractOutline(content)
  const variations =
  activeSentence
    ? sentenceVariations[activeSentence.id] ?? []
    : []

  // Stable refs for debounced saves
  const saveContentRef = useRef(saveContent)
  const renameDraftRef = useRef(renameDraft)
  const loadDraftsRef = useRef(loadDrafts)
  useEffect(() => { saveContentRef.current = saveContent })
  useEffect(() => { renameDraftRef.current = renameDraft })
  useEffect(() => { loadDraftsRef.current = loadDrafts })

  useEffect(() => {
    loadDraftsRef.current()
  }, [])

  useEffect(() => {
    if (draftId) {
      void loadDraft(draftId)
    } else {
      setDraft(null)
      setContent(emptyDoc)
      setSavedContentKey(serializeDoc(emptyDoc))
      setTitle('Untitled Draft')
      setUpdatedAt(null)
      setActiveSentence(null)
      setActiveParagraphId(null)
      setSources([])
      setProject(null)
      sourcesDirtyRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId])

  // Autosave the source list shortly after it changes. It has its own endpoint, so it
  // never affects the content autosave or its conflict detection.
  useEffect(() => {
    if (!selectedDraftId || !sourcesDirtyRef.current) return
    const timeoutId = window.setTimeout(() => {
      void saveSources()
    }, 800)
    return () => window.clearTimeout(timeoutId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, selectedDraftId, project?.id])

  useEffect(() => {
    if (!selectedDraftId || !contentDirty || saveStatus === 'saving' || saveStatus === 'conflict') return
    const timeoutId = window.setTimeout(() => {
      void saveContentRef.current(content, false)
    }, 1200)
    return () => window.clearTimeout(timeoutId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, contentDirty, saveStatus, selectedDraftId, updatedAt])

  useEffect(() => {
    if (!selectedDraftId || !titleDirty || saveStatus === 'conflict') return
    const timeoutId = window.setTimeout(() => {
      void renameDraftRef.current()
    }, 900)
    return () => window.clearTimeout(timeoutId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDraftId, title, titleDirty, saveStatus])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveContentRef.current(content, false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content])

  async function loadDrafts() {
    const res = await api.get<DraftSummary[]>('/api/drafts')
    if (!draftId && res.data[0]) {
      navigate(`/dashboard/${res.data[0].id}`, { replace: true })
    }
  }

  async function loadDraft(idToLoad: string) {
    const seq = ++loadSeq.current
    try {
      const res = await api.get<DraftDetail>(`/api/drafts/${idToLoad}`)
      // A chapter reads its sources and citation style from its project.
      const loadedProject = res.data.projectId
        ? (await api.get<ProjectDetail>(`/api/projects/${res.data.projectId}`)).data
        : null
      if (seq !== loadSeq.current) return // another draft was opened meanwhile

      const nextContent = ensureParagraphWorkspaces(normalizeDoc(res.data.content))
      // Sources saved before citations were structured get a cite key here; the list is saved again if any was assigned.
      const keyed = ensureCiteKeys(loadedProject ? loadedProject.sources : (res.data.sources ?? []))
      setActiveSentence(null)
      setActiveParagraphId(null)
      setContent(nextContent)
      setDraft(res.data)
      setProject(loadedProject)
      setSavedContentKey(serializeDoc(nextContent))
      setSaveStatus('saved')
      setTitle(res.data.title)
      setUpdatedAt(res.data.updatedAt)
      setSentenceVariations({})
      setShowVersions(false)
      setSources(keyed.sources)
      setCitationStyle(loadedProject ? loadedProject.citationStyle : loadCitationStyle())
      sourcesDirtyRef.current = keyed.changed
      setSourcesStatus(keyed.changed ? 'saving' : 'saved')
    } catch (error) {
      if (seq === loadSeq.current) setNotice(errorMessage(error, 'Could not open that draft.'))
    }
  }

  async function saveSources(): Promise<boolean> {
    if (!selectedDraftId) return true
    try {
      await api.put(project ? `/api/projects/${project.id}/sources` : `/api/drafts/${selectedDraftId}/sources`, { sources })
      sourcesDirtyRef.current = false
      setSourcesStatus('saved')
      return true
    } catch {
      setSourcesStatus('error')
      return false
    }
  }

  // Saves whatever is waiting (sources, title, text), so something that reads the saved copy, such as
  // a server-side export, or a move to another chapter, sees what is on screen.
  async function flushPending(): Promise<boolean> {
    if (sourcesDirtyRef.current && !(await saveSources())) return false
    if (titleDirty) await renameDraftRef.current()
    if (contentDirty) return saveContentRef.current(content, false)
    return true
  }

  function handleSourcesChange(next: Source[]) {
    sourcesDirtyRef.current = true
    setSourcesStatus('saving')
    setSources(next)
  }

  function handleCitationStyleChange(style: CitationStyle) {
    setCitationStyle(style)
    if (!project) {
      saveCitationStyle(style)
      return
    }
    // A project has one style for all its chapters, kept on the server.
    api
      .patch(`/api/projects/${project.id}`, { citationStyle: style })
      .then(() => setProject((p) => (p ? { ...p, citationStyle: style } : p)))
      .catch((error) => setNotice(errorMessage(error, 'Could not save the citation style for the project.')))
  }

  // The old way: the citation as plain text. Kept for drafts that were written that way.
  function insertCitation(text: string) {
    window.dispatchEvent(new CustomEvent('flowdraft:insert-text', { detail: text }))
  }

  // A real citation that points at the source and is drawn in whichever style is chosen.
  function citeSource(source: Source, locator: string) {
    if (!source.citeKey) return
    window.dispatchEvent(new CustomEvent('flowdraft:insert-citation', { detail: { citeKey: source.citeKey, locator } }))
  }

  function openSource(citeKey: string) {
    setShowSources(true)
    setShowVersions(false)
    setShowAssistant(false)
    setFocusSourceKey(citeKey)
    window.setTimeout(() => setFocusSourceKey(null), 3000)
  }

  // ---- chapters of a project

  async function selectChapter(chapterId: string) {
    if (!draft || chapterId === draft.id) return
    setProjectBusy(true)
    const saved = await flushPending()
    setProjectBusy(false)
    if (!saved) {
      setNotice('Your latest changes could not be saved, so the chapter was not switched.')
      return
    }
    navigate(`/dashboard/${chapterId}`)
  }

  async function addChapter() {
    if (!project) return
    setProjectBusy(true)
    try {
      if (!(await flushPending())) {
        setNotice('Your latest changes could not be saved, so no chapter was added.')
        return
      }
      const res = await api.post<DraftSummary>(`/api/projects/${project.id}/chapters`, {})
      navigate(`/dashboard/${res.data.id}`)
    } catch (error) {
      if (errorCode(error) === 'DRAFT_LIMIT') setUpgradeReason(errorMessage(error, 'The free plan has a limit on drafts. Upgrade for unlimited chapters.'))
      else setNotice(errorMessage(error, 'Could not add a chapter.'))
    } finally {
      setProjectBusy(false)
    }
  }

  async function reorderChapters(ids: string[]) {
    if (!project) return
    const before = project
    const byId = new Map(project.drafts.map((d) => [d.id, d]))
    setProject({ ...project, drafts: ids.map((id) => byId.get(id)).filter((d): d is DraftSummary => Boolean(d)) })
    try {
      await api.put(`/api/projects/${project.id}/chapters/reorder`, { ids })
    } catch (error) {
      setProject(before)
      setNotice(errorMessage(error, 'Could not save the new chapter order.'))
    }
  }

  async function updateChapter(chapterId: string, patch: ChapterPatch) {
    const res = await api.patch<DraftDetail>(`/api/drafts/${chapterId}`, patch)
    setProject((p) =>
      p
        ? {
            ...p,
            drafts: p.drafts.map((d) =>
              d.id === chapterId ? { ...d, chapterLabel: res.data.chapterLabel, targetWords: res.data.targetWords, stage: res.data.stage } : d,
            ),
          }
        : p,
    )
    // The open chapter's updatedAt moved; keep it, or the next autosave would report a conflict.
    if (draft && chapterId === draft.id) setUpdatedAt(res.data.updatedAt)
  }

  async function saveContent(nextContent: TipTapDoc, overwriteConflict: boolean): Promise<boolean> {
    if (!selectedDraftId) return true
    if (!overwriteConflict && serializeDoc(nextContent) === savedContentKey) {
      setSaveStatus('saved')
      return true
    }
    setSaveStatus('saving')
    try {
      const res = await api.put<{ draft: DraftDetail }>(`/api/drafts/${selectedDraftId}/content`, {
        content: nextContent,
        lastKnownUpdatedAt: overwriteConflict ? undefined : updatedAt,
      })
      const savedDoc = normalizeDoc(res.data.draft.content)
      setDraft(res.data.draft)
      setSavedContentKey(
        serializeDoc(savedDoc),
      )
      setDraft(res.data.draft)
      setSavedContentKey(serializeDoc(savedDoc))
      setSaveStatus('saved')
      setUpdatedAt(res.data.draft.updatedAt)
      await loadDrafts()
      return true
    } catch (error) {
      if (isConflictError(error)) {
        setSaveStatus('conflict')
      } else {
        setSaveStatus('error')
      }
      return false
    }
  }

  function handleContentChange(nextContent: TipTapDoc) {
    setContent(nextContent)
    setSaveStatus('unsaved')
    // Clear active sentence if it might have been removed
    if (activeSentence) {
      const paragraphs = getParagraphWorkspaces(nextContent)
      const stillExists = paragraphs.some(p => p.sentences.some(s => s.id === activeSentence.id))
      if (!stillExists) {
        setActiveSentence(null)
        setActiveParagraphId(null)
      }
    }
  }

  function handleSentenceSelect(
    sentence: SentenceItem | null,
  ) {
    setActiveSentence(sentence)

    if (!sentence) {
      setActiveParagraphId(null)
      return
    }

    const workspace =
      getParagraphWorkspaces(content)
        .find(p =>
          p.sentences.some(
            s => s.id === sentence.id,
          ),
        )

    setActiveParagraphId(
      workspace?.id ?? null,
    )
  }


  function createDraft() {
    if (isDirty) {
      setPendingAction({ type: 'create' })
      return
    }
    navigate('/new-draft')
  }

  async function renameDraft() {
    if (!draft || !titleDirty) return
    const nextTitle = title.trim() || 'Untitled Draft'
    const res = await api.patch<DraftDetail>(`/api/drafts/${draft.id}`, { title: nextTitle })
    setDraft(res.data)
    setSaveStatus(contentDirty ? 'unsaved' : 'saved')
    setTitle(res.data.title)
    setUpdatedAt(res.data.updatedAt)
    await loadDrafts()
  }

  function confirmPendingAction() {
    const action = pendingAction
    setPendingAction(null)
    if (!action) return
    if (action.type === 'select') {
      navigate(`/dashboard/${action.draftId}`)
    } else {
      navigate('/new-draft')
    }
  }

  function showPanel(panel: 'assistant' | 'sources' | 'versions' | null) {
    setShowAssistant(panel === 'assistant')
    setShowSources(panel === 'sources')
    setShowVersions(panel === 'versions')
  }

  async function generateSingleVariation() {
    // "Copy prompt only" was chosen on purpose: the Assistant is where the prompt is copied from.
    if (aiSettings.provider === 'none') {
      showPanel('assistant')
      return
    }

    // The person's own model (their Claude or Gemini key, or a local CLI) works on any plan.
    if (usesPersonalModel(aiSettings)) {
      if (!activeSentence) return
      setNotice('')
      try {
        const out = await runAssist(
          { action: 'variations', text: activeSentence.text, title, topic: draft?.topic ?? undefined, sources },
          aiSettings,
          isPro,
        )
        if (out.mode === 'prompt') {
          showPanel('assistant')
          setNotice(out.reason ?? 'Copy the prompt from the Assistant.')
          return
        }
        const made = out.variations ?? []
        setSentenceVariations(current => ({
          ...current,
          [activeSentence.id]: [...(current[activeSentence.id] ?? []), ...made],
        }))
      } catch (error) {
        const hint = (error as { response?: { data?: { hint?: string } } }).response?.data?.hint
        setNotice(`${errorMessage(error, 'Could not generate a variation. Please try again.')}${hint ? ` ${hint}` : ''}`)
      }
      return
    }

    // Free plan: show the upgrade prompt instead of calling the (Pro-only) hosted model.
    if (aiLocked) {
      setUpgradeReason('AI sentence variations with the hosted model are part of the Pro plan. You can also use your own Claude or Gemini key in AI settings, or the Assistant\u2019s copy-prompt route, for free.')
      return
    }
    if (!activeSentence) return

    setNotice('')
    try {
      const variation = await makeSentenceVariations(
        activeSentence.text
      )

      setSentenceVariations(current => ({
        ...current,
        [activeSentence.id]: [
          ...(current[activeSentence.id] ?? []),
          variation,
        ],
      }))
    } catch (error) {
      console.error('Failed to generate variation', error)
      if (errorCode(error) === 'PRO_REQUIRED') {
        setUpgradeReason('AI sentence variations are part of the Pro plan.')
      } else {
        setNotice(errorMessage(error, 'Could not generate a variation. Please try again.'))
      }
    }
  }

  // The Assistant's reply goes into the document: into the editor in Write, or over the selected
  // sentence in Refine. A [@key] in it becomes a real citation.
  function applyAiText(text: string, _action: AiAction, inline: boolean) {
    if (mode === 'production') {
      window.dispatchEvent(new CustomEvent('flowdraft:apply-ai-text', { detail: { text, inline } }))
    } else if (mode === 'editing' && inline && activeSentence) {
      replaceCurrentSentence(text)
    } else if (mode === 'editing' && inline) {
      setNotice('Select a sentence in Refine first, then apply the reply.')
    } else {
      setNotice('Open the Write view to insert this.')
    }
  }

  function addVariation() {
    if (!activeSentence) return

    setSentenceVariations(current => ({
      ...current,
      [activeSentence.id]: [
        ...(current[activeSentence.id] ?? []),
        '',
      ],
    }))
  }

  function deleteVariation(index: number) {
    if (!activeSentence) return

    setSentenceVariations(current => ({
      ...current,
      [activeSentence.id]:
        (current[activeSentence.id] ?? []).filter(
          (_, i) => i !== index
        ),
    }))
  }
  
  function replaceCurrentSentence(
    newText: string,
  ) {
    if (!activeSentence) {
      return
    }

    const paragraphs =
      getParagraphWorkspaces(content)

    const workspace =
      paragraphs.find(p =>
        p.sentences.some(
          s =>
            s.id === activeSentence.id,
        ),
      )

    if (!workspace) {
      return
    }

    const updatedSentences =
      workspace.sentences.map(
        sentence =>
          sentence.id ===
          activeSentence.id
            ? {
                ...sentence,
                text: newText,
              }
            : sentence,
      )

    const newDoc =
      updateParagraphSentences(
        content,
        workspace.headingId,
        updatedSentences,
      )

    handleContentChange(newDoc)

    setActiveSentence({
      ...activeSentence,
      text: newText,
    })
  }

  // function useVariation(paragraphId: string, sentenceId: string, newText: string) {
  //   const paragraphs = getParagraphWorkspaces(content)
  //   const targetParagraph = paragraphs.find(p => p.id === paragraphId)
  //   if (!targetParagraph) return

  //   const updatedSentences = targetParagraph.sentences.map(s =>
  //     s.id === sentenceId ? { ...s, text: newText } : s
  //   )

  //   const newDoc = updateParagraphSentences(content, targetParagraph.headingId, updatedSentences)
  //   handleContentChange(newDoc)
  //   // Update active sentence reference
  //   if (activeSentence && activeSentence.id === sentenceId) {
  //     setActiveSentence({ ...activeSentence, text: newText })
  //   }
  // }

  function updateVariation(index: number, text: string) {
    if (!activeSentence) return

    setSentenceVariations(current => ({
      ...current,
      [activeSentence.id]:
        (current[activeSentence.id] ?? []).map(
          (v, i) => (i === index ? text : v)
        ),
    }))
  }

  function addOutline(level: number, afterBlockIndex?: number) {
    if (!confirmStructuralEdit()) return
    handleContentChange(addOutlineHeading(content, level, afterBlockIndex))
  }

  function renameOutline(blockIndex: number, nextTitle: string) {
    handleContentChange(renameOutlineHeading(content, blockIndex, nextTitle))
  }

  function moveOutline(fromBlockIndex: number, toBlockIndex: number) {
    if (!confirmStructuralEdit()) return
    handleContentChange(moveOutlineBlock(content, fromBlockIndex, toBlockIndex))
  }

  function deleteOutline(blockIndex: number) {
    if (!confirmStructuralEdit()) return
    handleContentChange(deleteOutlineBlock(content, blockIndex))
  }

  function confirmStructuralEdit() {
    if (workflowStage === 'draft' || countWords(content) === 0) return true
    return window.confirm('This changes your outline structure and linked paragraph order. Continue?')
  }

  async function requestStageChange(nextStage: WorkflowStage) {
    setWorkflowStage(nextStage)
    if (nextStage === 'editing') setMode('editing')
    else if (nextStage === 'draft') setMode('production')
    else if (nextStage === 'export') setMode('preview')
  }

  async function copyDraftToClipboard() {
    if (!draft) return
    await navigator.clipboard.writeText(`${title}\n\n${docToExportText(content, sources, citationStyle)}`)
  }

  // DOCX, PDF and text are built here from what is on screen. Markdown, LaTeX and BibTeX come from the
  // server (the same code the project kits use), so they are made from the saved copy: it is saved first.
  async function exportDraft(format: ExportFormat) {
    if (!draft) return

    if (format === 'copy') {
      void copyDraftToClipboard()
      return
    }

    const safeTitle =
      title
        .trim()
        .replace(/[^\w-]+/g, '-')
        .replace(/^-|-$/g, '') || 'flowdraft'

    if (format === 'txt') {
      const text = `${title}\n\n${docToExportText(content, sources, citationStyle)}\n`
      downloadBlob(`${safeTitle}.txt`, new Blob([text], { type: 'text/plain;charset=utf-8' }))
      return
    }

    // DOCX (lazy loaded)
    if (format === 'docx') {
      const { buildDocxBlob } = await import('../lib/document')
      const blob = await buildDocxBlob(title, content, { sources, style: citationStyle })
      downloadBlob(`${safeTitle}.docx`, blob)
      return
    }

    // PDF (lazy loaded)
    if (format === 'pdf') {
      const html2pdfModule = await import('html2pdf.js')
      const html2pdf = html2pdfModule.default

      const element = document.createElement('div')

      element.style.padding = '40px'
      element.style.fontFamily = 'sans-serif'
      element.style.color = '#1a1a1a'
      element.style.maxWidth = '800px'
      element.style.margin = '0 auto'

      element.innerHTML = `
        <h1 style="font-size:28px;margin-bottom:24px;">
          ${escapeHtml(title)}
        </h1>

        ${docToHtml(content, sources, citationStyle)}
        ${referencesHtmlFor(content, sources, citationStyle)}
      `

      html2pdf()
        .set({
          margin: 10,
          filename: `${safeTitle}.pdf`,
          image: {
            type: 'jpeg',
            quality: 0.98,
          },
          html2canvas: {
            scale: 2,
          },
          jsPDF: {
            unit: 'mm',
            format: 'a4',
            orientation: 'portrait',
          },
        })
        .from(element)
        .save()

      return
    }

    // Everything else is built by the server.
    const style = `style=${citationStyle}`
    const targets: Record<Exclude<ExportFormat, 'copy' | 'txt' | 'docx' | 'pdf'>, { path: string; fallback: string } | null> = {
      'md-text': { path: `/api/exports/drafts/${draft.id}/markdown?mode=text&${style}`, fallback: `${safeTitle}.md` },
      'md-pandoc': { path: `/api/exports/drafts/${draft.id}/markdown?mode=pandoc&${style}`, fallback: `${safeTitle}-pandoc.md` },
      'md-wiki': { path: `/api/exports/drafts/${draft.id}/markdown?mode=wiki&${style}`, fallback: `${safeTitle}-wiki.md` },
      tex: { path: `/api/exports/drafts/${draft.id}/latex?${style}`, fallback: `${safeTitle}.tex` },
      bib: { path: `/api/exports/drafts/${draft.id}/bibtex`, fallback: `${safeTitle}.bib` },
      'kit-tex': project ? { path: `/api/exports/projects/${project.id}/latex-kit?${style}`, fallback: 'latex-kit.zip' } : null,
      'kit-md': project ? { path: `/api/exports/projects/${project.id}/markdown-kit?mode=pandoc&${style}`, fallback: 'markdown-kit.zip' } : null,
    }
    const target = targets[format]
    if (!target) return

    setNotice('')
    try {
      if (!(await flushPending())) {
        setNotice('Your latest changes could not be saved, so the export was not made.')
        return
      }
      const res = await api.get<Blob>(target.path, { responseType: 'blob' })
      const disposition = String(res.headers['content-disposition'] ?? '')
      downloadBlob(/filename="([^"]+)"/.exec(disposition)?.[1] ?? target.fallback, res.data)
      const missing = String(res.headers['x-missing-citations'] ?? '')
      if (missing) setNotice(`Exported, but these citations have no source in the list: ${missing}.`)
    } catch (error) {
      setNotice(await exportErrorMessage(error))
    }
  }

  function closeOnboarding() {
    localStorage.setItem('flowdraft-onboarded', 'true')
    setShowOnboarding(false)
  }

  return (
    <div className={`app-shell${focusMode ? ' is-focus-mode' : ''}`}>
      <div className={`sidebar-wrapper ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
        <Sidebar
          activeSentence={activeSentence}
          activeParagraphId={activeParagraphId}
          collapsed={sidebarCollapsed}
          mode={mode}
          outlineItems={outlineItems}
          variations={variations}
          aiLocked={aiLocked}
          sidebarWidth={sidebarWidth}
          outlineTitle={project ? 'Sections' : 'Chapters'}
          projectSlot={
            project && draft ? (
              <ChapterRail
                project={project}
                activeId={draft.id}
                liveWords={wordCount}
                busy={projectBusy}
                onSelect={(id) => void selectChapter(id)}
                onReorder={(ids) => void reorderChapters(ids)}
                onAdd={() => void addChapter()}
                onUpdate={updateChapter}
              />
            ) : undefined
          }
          onSidebarWidthChange={setSidebarWidth}
          onAddOutline={addOutline}
          onCollapseChange={setSidebarCollapsed}
          onCreateDraft={createDraft}
          onMoveOutline={moveOutline}
          onRenameOutline={renameOutline}
          onDeleteOutline={deleteOutline}
          onUseVariation={replaceCurrentSentence}
          onVariationChange={updateVariation}
          onAddVariation={addVariation}
          onDeleteVariation={deleteVariation}
          onGenerateSingleVariation={generateSingleVariation}
        />
      </div>

      <main className="main-workspace">
        <header className="topbar">
          <div className="title-stack">
            {sidebarCollapsed && (
              <button
                className="icon-button sidebar-toggle"
                type="button"
                aria-label="Open sidebar"
                title="Open sidebar"
                onClick={() => setSidebarCollapsed(false)}
              >
                <Menu size={17} />
              </button>
            )}
            <button
              className="project-back-button"
              type="button"
              aria-label="Back to projects"
              title="Back to projects list"
              onClick={() => navigate('/projects')}
            >
              <ArrowLeft size={17} />
            </button>
            {project && (
              <span className="project-crumb" title={project.title}>
                {project.title}
                <span aria-hidden="true"> / </span>
              </span>
            )}
            <input
              className="title-input"
              aria-label={project ? 'Chapter title' : 'Draft title'}
              disabled={!draft}
              value={title}
              onBlur={renameDraft}
              onChange={(event) => {
                setTitle(event.target.value)
                setSaveStatus('unsaved')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
            />
          </div>

          <div className="topbar-actions">
            {(saveStatus === 'conflict' || localStorage.getItem('pref-show-autosave') !== 'false') && (
              <span className={`save-pill status-${saveStatus}`}>
                {saveStatus === 'conflict' ? 'Conflict detected' : saveStatus}
              </span>
            )}

            {me && (
              <span className={`mz-plan ${me.plan === 'pro' ? 'mz-plan-pro' : ''}`}>
                {me.plan === 'pro' ? 'Pro' : 'Free'}
                {me.plan !== 'pro' && (
                  <button
                    type="button"
                    onClick={() => setUpgradeReason('Upgrade for AI sentence variations, unlimited drafts and no ads.')}
                  >
                    Upgrade
                  </button>
                )}
              </span>
            )}

            <button
              className={`icon-button${showAssistant ? ' is-active' : ''}`}
              type="button"
              aria-label="Writing assistant"
              aria-pressed={showAssistant}
              title="Writing assistant"
              disabled={!draft}
              onClick={() => showPanel(showAssistant ? null : 'assistant')}
            >
              <Sparkles size={17} />
            </button>

            <button
              className="icon-button"
              type="button"
              aria-label="AI settings"
              title="Choose the AI model"
              onClick={() => setShowAiSettings(true)}
            >
              <Settings2 size={17} />
            </button>

            <button
              className={`icon-button${showSources ? ' is-active' : ''}`}
              type="button"
              aria-label="Sources and citations"
              aria-pressed={showSources}
              title="Sources and citations"
              disabled={!draft}
              onClick={() => showPanel(showSources ? null : 'sources')}
            >
              <BookMarked size={17} />
            </button>

            <button
              className="icon-button"
              type="button"
              aria-label="Send feedback"
              title="Send feedback"
              onClick={() => setShowFeedback(true)}
            >
              <MessageSquare size={17} />
            </button>

            <button
              className="icon-button"
              type="button"
              aria-label="Version history"
              title="Version History"
              disabled={!draft}
              onClick={() => showPanel(showVersions ? null : 'versions')}
            >
              <History size={17} />
            </button>

            <div className="export-dropdown-container" style={{ position: 'relative' }}>
              <button
                className="soft-button export-toggle-btn"
                type="button"
                aria-label="Export options"
                title="Export options"
                disabled={!draft}
                onClick={() => setExportMenuOpen(!exportMenuOpen)}
              >
                <span>Export</span>
                <ChevronDown size={14} />
              </button>
              {exportMenuOpen && (
                <div className="canva-export-card">
                  <div className="canva-export-header">
                    <h4>Share & Export</h4>
                  </div>
                  <div className="canva-export-body export-menu-scroll">
                    {([
                      ['docx', 'Download DOCX', true],
                      ['pdf', 'Download PDF', false],
                      ['txt', 'Plain text (.txt)', false],
                      ['copy', 'Copy to Clipboard', false],
                    ] as const).map(([format, label, primary]) => (
                      <button
                        key={format}
                        className={`canva-export-btn ${primary ? 'primary-action' : 'soft-button'}`}
                        type="button"
                        onClick={() => {
                          void exportDraft(format)
                          setExportMenuOpen(false)
                        }}
                      >
                        {format !== 'copy' && <Download size={16} />} {label}
                      </button>
                    ))}

                    <p className="export-group-label">For research and typesetting</p>
                    {([
                      ['md-text', 'Markdown, citations as text (.md)'],
                      ['md-pandoc', 'Markdown for Pandoc [@key] (.md)'],
                      ['md-wiki', 'Markdown with [[key]] links (.md)'],
                      ['tex', 'LaTeX chapter (.tex)'],
                      ['bib', 'BibTeX references (.bib)'],
                    ] as const).map(([format, label]) => (
                      <button
                        key={format}
                        className="canva-export-btn soft-button"
                        type="button"
                        onClick={() => {
                          void exportDraft(format)
                          setExportMenuOpen(false)
                        }}
                      >
                        <Download size={16} /> {label}
                      </button>
                    ))}

                    {project && (
                      <>
                        <p className="export-group-label">Whole project: {project.title}</p>
                        <button
                          className="canva-export-btn soft-button"
                          type="button"
                          onClick={() => {
                            void exportDraft('kit-tex')
                            setExportMenuOpen(false)
                          }}
                        >
                          <Download size={16} /> LaTeX project (.zip)
                        </button>
                        <button
                          className="canva-export-btn soft-button"
                          type="button"
                          onClick={() => {
                            void exportDraft('kit-md')
                            setExportMenuOpen(false)
                          }}
                        >
                          <Download size={16} /> Markdown chapters (.zip)
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="workspace-mode-row">
          <div className="segmented-control" role="tablist" aria-label="Editor modes">
            <button
              className={`segmented-tab ${workflowStage === 'draft' ? 'is-active' : ''}`}
              type="button"
              role="tab"
              aria-selected={workflowStage === 'draft'}
              onClick={() => void requestStageChange('draft')}
            >
              Write
            </button>
            <button
              className={`segmented-tab ${workflowStage === 'editing' ? 'is-active' : ''}`}
              type="button"
              role="tab"
              aria-selected={workflowStage === 'editing'}
              onClick={() => void requestStageChange('editing')}
            >
              Refine
            </button>
            <button
              className={`segmented-tab ${workflowStage === 'export' ? 'is-active' : ''}`}
              type="button"
              role="tab"
              aria-selected={workflowStage === 'export'}
              onClick={() => void requestStageChange('export')}
            >
              Preview
            </button>
          </div>
        </div>

        {notice && (
          <div className="mz-banner" role="status">
            {notice}{' '}
            <button type="button" onClick={() => setNotice('')}>Dismiss</button>
          </div>
        )}

        {selectedDraftId ? (
          <ErrorBoundary label="The editor" resetKey={selectedDraftId}>
            <EditorPanel
              activeSentenceId={activeSentence?.id ?? null}
              content={content}
              focusMode={focusMode}
              mode={mode}
              sources={sources}
              citationStyle={citationStyle}
              onContentChange={handleContentChange}
              onSentenceSelect={handleSentenceSelect}
              onFocusModeToggle={() => setFocusMode((f) => !f)}
              onOpenSource={openSource}
            />
          </ErrorBoundary>
        ) : (
          <section className="workspace-panel empty-state">
            <Download size={26} />
            <h1>Create or select a draft.</h1>
          </section>
        )}

        <div className="workspace-meta">
          <span>{wordCount} words</span>
          <span>{characterCount} characters</span>
        </div>

        <AdSlot plan={me?.plan} variant="compact" />
      </main>

      {upgradeReason && (
        <UpgradePrompt message={upgradeReason} onClose={() => setUpgradeReason(null)} />
      )}

      {showFeedback && <FeedbackDialog onClose={() => setShowFeedback(false)} />}

      {showSources && draft && (
        <ErrorBoundary label="The sources panel" resetKey={draft.id}>
          <SourcesPanel
            sources={sources}
            style={citationStyle}
            canInsert={mode === 'production'}
            saveStatus={sourcesStatus}
            scope={project ? 'project' : 'draft'}
            citedCounts={citationCounts(content)}
            focusKey={focusSourceKey}
            onChange={handleSourcesChange}
            onStyleChange={handleCitationStyleChange}
            onInsert={insertCitation}
            onCite={citeSource}
            onClose={() => setShowSources(false)}
          />
        </ErrorBoundary>
      )}

      {showAssistant && draft && (
        <ErrorBoundary label="The assistant" resetKey={draft.id}>
          <AiPanel
            settings={aiSettings}
            isPro={isPro}
            sources={sources}
            title={title}
            topic={draft.topic}
            seedText={mode === 'editing' ? (activeSentence?.text ?? '') : ''}
            canInsert={mode === 'production'}
            onApply={applyAiText}
            onOpenSettings={() => setShowAiSettings(true)}
            onUpgrade={setUpgradeReason}
            onClose={() => setShowAssistant(false)}
          />
        </ErrorBoundary>
      )}

      {showAiSettings && <AiProviderSettings settings={aiSettings} isPro={isPro} onClose={() => setShowAiSettings(false)} />}

      {pendingAction && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="switch-draft-title">
            <h2 id="switch-draft-title">Unsaved changes</h2>
            <p>Switching now will discard the edits that have not finished saving.</p>
            <div className="modal-actions">
              <button type="button" onClick={() => setPendingAction(null)}>Stay</button>
              <button type="button" className="danger-confirm" onClick={confirmPendingAction}>Discard and continue</button>
            </div>
          </section>
        </div>
      )}

      {saveStatus === 'conflict' && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
            <h2 id="conflict-title">Draft changed elsewhere</h2>
            <p>A newer copy exists in another tab or device. Reload it, or overwrite it with this copy.</p>
            <div className="modal-actions">
              <button type="button" onClick={() => selectedDraftId && void loadDraft(selectedDraftId)}>Reload newer copy</button>
              <button type="button" className="danger-confirm" onClick={() => void saveContent(content, true)}>Overwrite with this copy</button>
            </div>
          </section>
        </div>
      )}

      {showOnboarding && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal onboarding-modal" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
            <h2 id="onboarding-title">Welcome to FlowDraft</h2>
            <p>Draft fast in Production, tighten sentences in Editing, and review the final shape in Preview.</p>
            <div className="modal-actions">
              <button type="button" onClick={closeOnboarding}>Start writing</button>
            </div>
          </section>
        </div>
      )}

      {showVersions && draft && (
        <VersionsPanel
          draftId={draft.id}
          onBeforeCheckpoint={async () => {
            if (!(await flushPending())) throw new Error('Could not save before the checkpoint.')
          }}
          onClose={() => setShowVersions(false)}
          onRestore={(restoredDraft) => {
            const nextContent = normalizeDoc(restoredDraft.content)
            setDraft(restoredDraft)
            setContent(nextContent)
            setSavedContentKey(serializeDoc(nextContent))
            setUpdatedAt(restoredDraft.updatedAt)
            setSaveStatus('saved')
            setActiveSentence(null)
            setActiveParagraphId(null)
          }}
        />
      )}
    </div>
  )
}



// A failed download arrives as a Blob, so its JSON message has to be read out of it.
async function exportErrorMessage(error: unknown): Promise<string> {
  const data = (error as { response?: { data?: unknown } }).response?.data
  if (data instanceof Blob) {
    try {
      const body = JSON.parse(await data.text()) as { error?: unknown }
      if (typeof body.error === 'string' && body.error) return body.error
    } catch {
      // not JSON; fall through to the generic message
    }
  }
  return errorMessage(error, 'The export failed. Please try again.')
}

function isConflictError(error: unknown) {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'response' in error &&
    (error as { response?: { status?: number } }).response?.status === 409,
  )
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}