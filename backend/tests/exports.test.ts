import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { exportDraftBibtex, exportDraftLatex, exportDraftMarkdown, exportProjectLatexKit, exportProjectMarkdownKit, fileSlug } from '../src/lib/exports.js'
import { crc32, safeZipPath, unzip, zip } from '../src/lib/zip.js'
import { ensureCiteKeys } from '../src/lib/shared/citations.js'
import { jsonEqual } from '../src/lib/draftFields.js'
import type { Source, TipTapDoc } from '../src/lib/shared/types.js'

const base = (over: Partial<Source>): Source => ({ id: 'x', authors: [], title: '', year: '', container: '', url: '', doi: '', ...over })
const sources = ensureCiteKeys([
  base({ id: '1', authors: ['Smith, John'], title: 'Deep learning', year: '2024', container: 'Journal of Writing' }),
  base({ id: '2', authors: ['Wong, Mei'], title: 'On citation', year: '2021', container: 'Press' }),
  base({ id: '3', authors: ['Unused, Una'], title: 'Never cited', year: '2000' }),
]).sources

const cite = (citeKey: string) => ({ type: 'citation', attrs: { citeKey } })
const chapter = (...content: TipTapDoc['content']): TipTapDoc => ({ type: 'doc', content })
const ch1 = chapter({ type: 'paragraph', content: [{ type: 'text', text: 'First ' }, cite('smith2024'), { type: 'text', text: '.' }] })
const ch2 = chapter(
  { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Second' }] },
  { type: 'paragraph', content: [{ type: 'text', text: 'Again ' }, cite('wong2021'), { type: 'text', text: ' and ' }, cite('smith2024'), { type: 'text', text: '.' }] },
)

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

describe('single-draft exports', () => {
  it('LaTeX compiles on its own: the bibliography is inside the file', () => {
    const { tex, missing } = exportDraftLatex({ title: 'My Essay', content: ch2 }, sources, 'apa')
    expect(missing).toEqual([])
    expect(tex).toContain('\\begin{thebibliography}')
    expect(tex).toContain('\\bibitem{smith2024}')
    expect(tex).toContain('\\bibitem{wong2021}')
    expect(tex).not.toContain('Never cited')
    expect(tex).toContain('\\cite{wong2021}')
  })

  it('reports a citation whose source is gone', () => {
    const { tex, missing } = exportDraftLatex({ title: 'T', content: chapter({ type: 'paragraph', content: [cite('ghost1')] }) }, sources, 'apa')
    expect(missing).toEqual(['ghost1'])
    expect(tex).toContain('ghost1')
  })

  it('BibTeX has only cited sources', () => {
    const bib = exportDraftBibtex({ title: 'T', content: ch1 }, sources)
    expect(bib).toContain('smith2024')
    expect(bib).not.toContain('wong2021')
  })

  it('Markdown: rendered text lists references; Pandoc names the bibliography', () => {
    const rendered = exportDraftMarkdown({ title: 'T', content: ch1 }, sources, 'apa', 'text')
    expect(rendered).toContain('(Smith, 2024)')
    expect(rendered).toContain('## References')
    const pandoc = exportDraftMarkdown({ title: 'T', content: ch1 }, sources, 'apa', 'pandoc')
    expect(pandoc).toContain('bibliography: references.bib')
    expect(pandoc).toContain('[@smith2024]')
    expect(pandoc).not.toContain('## References')
  })
})

describe('project kits', () => {
  const project = { title: 'My Thesis' }
  const drafts = [
    { title: 'Introduction', chapterLabel: 'Chapter 1', content: ch1 },
    { title: 'Second: Method?', chapterLabel: 'Chapter 2', content: ch2 },
  ]

  it('LaTeX kit: one file per chapter in order, one .bib with only cited sources, and a verification', () => {
    const kit = exportProjectLatexKit(project, drafts, sources, 'apa')
    const paths = kit.entries.map((e) => e.path)
    expect(paths).toEqual(['main.tex', '00_preamble.tex', 'chapters/01_introduction.tex', 'chapters/02_second-method.tex', 'references.bib', 'README.txt'])
    expect(kit.verification.missing).toEqual([])
    expect(kit.verification.unused).toEqual([])
    expect(kit.verification.cited.sort()).toEqual(['smith2024', 'wong2021'])
    const bib = String(kit.entries.find((e) => e.path === 'references.bib')!.data)
    expect(bib).not.toContain('Never cited')
    const main = String(kit.entries[0].data)
    expect(main.indexOf('01_introduction')).toBeLessThan(main.indexOf('02_second-method'))
  })

  it('survives a zip round trip byte for byte', () => {
    const kit = exportProjectLatexKit(project, drafts, sources, 'ieee')
    const files = unzip(zip(kit.entries))
    expect([...files.keys()]).toEqual(kit.entries.map((e) => e.path))
    for (const e of kit.entries) expect(text(files.get(e.path)!)).toBe(String(e.data))
  })

  it('Markdown kit: numbered chapter files and references.bib', () => {
    const entries = exportProjectMarkdownKit(project, drafts, sources, 'apa', 'pandoc')
    expect(entries.map((e) => e.path)).toEqual(['01 - Introduction.md', '02 - Second Method.md', 'references.bib', 'README.txt'])
    expect(String(entries[0].data)).toContain('[@smith2024]')
  })
})

describe('zip and file names', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('keeps paths inside the archive', () => {
    expect(safeZipPath('../../etc/passwd')).toBe('_/_/etc/passwd')
    expect(safeZipPath('C:\\evil\\x.tex')).not.toContain(':')
  })

  it('slugs file names', () => {
    expect(fileSlug('Méthode: Étude 1?')).toBe('methode-etude-1')
    expect(fileSlug('???')).toBe('chapter')
  })
})

describe('jsonEqual', () => {
  it('ignores key order, which Postgres JSONB does not keep', () => {
    expect(jsonEqual({ a: 1, b: { c: [1, 2], d: 'x' } }, { b: { d: 'x', c: [1, 2] }, a: 1 })).toBe(true)
    expect(jsonEqual({ a: 1 }, { a: 2 })).toBe(false)
    expect(jsonEqual([1, 2], [2, 1])).toBe(false)
    expect(jsonEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true)
  })
})

describe('the shared code is mirrored into the frontend', () => {
  it('has no drift between backend/src/lib/shared and frontend/src/lib/shared', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const from = join(here, '..', 'src', 'lib', 'shared')
    const to = join(here, '..', '..', 'frontend', 'src', 'lib', 'shared')
    const banner = '// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.\n'
    const files = readdirSync(from).filter((f) => f.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) expect(readFileSync(join(to, f), 'utf8'), `${f} is out of sync: run node scripts/sync-shared.mjs`).toBe(banner + readFileSync(join(from, f), 'utf8'))
  })
})
