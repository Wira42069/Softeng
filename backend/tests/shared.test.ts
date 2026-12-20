import { describe, expect, it } from 'vitest'
import {
  bibKeys,
  collectCitedKeys,
  ensureCiteKeys,
  inTextCitation,
  referenceList,
  referenceText,
  sourcesByKey,
  toBibtex,
  verifyCitations,
} from '../src/lib/shared/citations.js'
import { countWords, docToHtml, docToLatex, docToMarkdown, docToText, markdownToBlocks, parseInline } from '../src/lib/shared/convert.js'
import { applySectionSentences, fillEmptySection, getParagraphWorkspaces, updateParagraphSentences } from '../src/lib/shared/structure.js'
import type { Source, TipTapDoc } from '../src/lib/shared/types.js'
import { sanitizeSources } from '../src/lib/sources.js'

const src = (over: Partial<Source>): Source => ({ id: 'x', authors: [], title: '', year: '', container: '', url: '', doi: '', ...over })

const smith = src({ id: '1', authors: ['Smith, John', 'Lee, Ana'], title: 'Deep learning for essays', year: '2024', container: 'Journal of Writing', doi: '10.1000/abc' })
const wong = src({ id: '2', authors: ['Wong, Mei'], title: 'On citation', year: '2021', container: 'Press' })
const trio = src({ id: '3', authors: ['Adams, A', 'Brown, B', 'Clark, C'], title: 'Three authors', year: '2019' })

const cite = (citeKey: string, locator?: string) => ({ type: 'citation', attrs: { citeKey, ...(locator ? { locator } : {}) } })
const text = (t: string, marks?: { type: string }[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })
const doc = (...content: TipTapDoc['content']): TipTapDoc => ({ type: 'doc', content })
const para = (...content: TipTapDoc['content']) => ({ type: 'paragraph', content })

describe('cite keys', () => {
  it('assigns authorYear keys and suffixes clashes', () => {
    const a = src({ id: 'a', authors: ['Smith, A'], year: '2024', title: 'One' })
    const b = src({ id: 'b', authors: ['Smith, B'], year: '2024', title: 'Two' })
    const { sources, changed } = ensureCiteKeys([a, b])
    expect(changed).toBe(true)
    expect(sources.map((s) => s.citeKey)).toEqual(['smith2024', 'smith2024a'])
  })

  it('keeps keys it already has, so placed citations never move', () => {
    const first = ensureCiteKeys([smith, wong]).sources
    const again = ensureCiteKeys([wong, ...first.slice(0, 1), src({ id: '9', authors: ['Smith, Z'], year: '2024', title: 'New' })].map((s, i) => (i === 2 ? s : { ...s })))
    expect(again.sources.find((s) => s.id === '1')?.citeKey).toBe(first[0].citeKey)
    expect(again.sources.find((s) => s.id === '9')?.citeKey).not.toBe(first[0].citeKey)
    expect(ensureCiteKeys(first).changed).toBe(false)
  })

  it('names an author-less source from its title', () => {
    const { sources } = ensureCiteKeys([src({ title: 'The Rise of Tools', year: '2020' })])
    expect(sources[0].citeKey).toBe('rise2020')
  })

  it('sanitizeSources keeps a valid key and drops an invalid one', () => {
    const out = sanitizeSources([{ ...smith, citeKey: 'keep2024' }, { ...wong, citeKey: 'bad key!' }])!
    expect(out[0].citeKey).toBe('keep2024')
    expect(out[1].citeKey).toBe('wong2021')
    expect(sanitizeSources('nope')).toBeNull()
  })
})

describe('in-text citations and references', () => {
  it('APA', () => {
    expect(inTextCitation(smith, 'apa')).toBe('(Smith & Lee, 2024)')
    expect(inTextCitation(trio, 'apa')).toBe('(Adams et al., 2019)')
    expect(inTextCitation(wong, 'apa', { locator: 'p. 7' })).toBe('(Wong, 2021, p. 7)')
    expect(referenceText(wong, 'apa')).toBe('Wong, M. (2021). On citation. Press.')
  })

  it('MLA uses the page only', () => {
    expect(inTextCitation(wong, 'mla', { locator: 'p. 7' })).toBe('(Wong 7)')
    expect(inTextCitation(smith, 'mla')).toBe('(Smith and Lee)')
  })

  it('IEEE numbers by first appearance and keeps the locator', () => {
    expect(inTextCitation(wong, 'ieee', { number: 2, locator: 'p. 7' })).toBe('[2, p. 7]')
    const byKey = sourcesByKey(ensureCiteKeys([smith, wong]).sources)
    const list = referenceList(['wong2021', 'smith2024'], byKey, 'ieee')
    expect(list.entries.map((e) => e.citeKey)).toEqual(['wong2021', 'smith2024'])
    expect(list.entries[0].text.startsWith('[1] ')).toBe(true)
    expect(list.entries[1].text.startsWith('[2] ')).toBe(true)
  })

  it('APA references sort by family name and report keys with no source', () => {
    const byKey = sourcesByKey(ensureCiteKeys([wong, smith]).sources)
    const list = referenceList(['wong2021', 'smith2024', 'ghost2000'], byKey, 'apa')
    expect(list.entries.map((e) => e.citeKey)).toEqual(['smith2024', 'wong2021'])
    expect(list.missing).toEqual(['ghost2000'])
    expect(list.title).toBe('References')
  })
})

describe('word count', () => {
  it('does not count the full stop left after a citation chip', () => {
    const d = doc(para(text('Writing improves with practice'), cite('smith2024'), text('.')))
    expect(countWords(d)).toBe(4)
  })

  it('counts words across blocks', () => {
    expect(countWords(doc(para(text('one two')), { type: 'heading', attrs: { level: 2 }, content: [text('three')] }))).toBe(3)
  })
})

describe('Markdown and text', () => {
  const sources = ensureCiteKeys([smith, wong]).sources
  const byKey = sourcesByKey(sources)
  const d = doc(
    { type: 'heading', attrs: { level: 1 }, content: [text('Intro')] },
    para(text('Models help '), text('a lot', [{ type: 'bold' }]), text(' '), cite('smith2024', 'p. 3'), text('. Then $E=mc^2$ holds '), cite('wong2021'), text('.')),
  )

  it('writes Pandoc and wiki citations', () => {
    const pandoc = docToMarkdown(d, { citationMode: 'pandoc' })
    expect(pandoc).toContain('# Intro')
    expect(pandoc).toContain('[@smith2024, p. 3]')
    expect(pandoc).toContain('[@wong2021]')
    expect(pandoc).toContain('**a lot**')
    expect(pandoc).toContain('$E=mc^2$') // math is not escaped
    const wiki = docToMarkdown(d, { citationMode: 'wiki' })
    expect(wiki).toContain('[[smith2024|p. 3]]')
    expect(wiki).toContain('[[wong2021]]')
  })

  it('renders citations in the chosen style', () => {
    expect(docToMarkdown(d, { citationMode: 'text', sourcesByKey: byKey, style: 'apa' })).toContain('(Smith & Lee, 2024, p. 3)')
    expect(docToMarkdown(d, { citationMode: 'text', sourcesByKey: byKey, style: 'ieee' })).toContain('[1, p. 3]')
    expect(docToText(d, byKey, 'ieee')).toContain('[2]')
  })

  it('shows a visible placeholder for a citation with no source', () => {
    expect(docToText(doc(para(cite('ghost1'))), new Map(), 'apa')).toBe('[ghost1?]')
  })

  it('round-trips [@key] through parseInline and markdownToBlocks', () => {
    const nodes = parseInline('A claim [@smith2024, p. 3] and **bold** text.', { trustPandoc: true })
    const cites = nodes.filter((n) => n.type === 'citation')
    expect(cites).toHaveLength(1)
    expect(cites[0].attrs).toMatchObject({ citeKey: 'smith2024', locator: 'p. 3' })
    expect(nodes.some((n) => n.marks?.some((m) => m.type === 'bold'))).toBe(true)

    const blocks = markdownToBlocks('## Head\n\n- one [@wong2021]\n- two\n\nPlain [@ghost9].', (k) => k === 'wong2021')
    expect(blocks[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } })
    expect(blocks[1].type).toBe('bulletList')
    expect(JSON.stringify(blocks[1])).toContain('"citeKey":"wong2021"')
    // an unknown key stays as text instead of becoming a broken chip
    expect(JSON.stringify(blocks[2])).not.toContain('"citeKey":"ghost9"')
  })
})

describe('HTML', () => {
  it('renders citations and keeps alignment', () => {
    const byKey = sourcesByKey(ensureCiteKeys([smith]).sources)
    const html = docToHtml(
      doc({ type: 'paragraph', attrs: { textAlign: 'center' }, content: [text('Hello '), cite('smith2024'), text('.')] }),
      { byKey, style: 'apa' },
    )
    expect(html).toContain('(Smith &amp; Lee, 2024)')
    expect(html).toContain('text-align')
  })
})

describe('HTML keeps the editor formatting and stays safe', () => {
  const html = (n: object) => docToHtml(doc({ type: 'paragraph', content: [n as never] }), { byKey: new Map(), style: 'apa' })

  it('keeps colour, font, underline and links', () => {
    const out = html({ type: 'text', text: 'Hi', marks: [{ type: 'textStyle', attrs: { color: '#067044', fontFamily: 'Comic Sans MS, Comic Sans' } }, { type: 'underline' }, { type: 'link', attrs: { href: 'https://example.org/a?b=1&c=2' } }] })
    expect(out).toContain('color:#067044')
    expect(out).toContain('font-family:Comic Sans MS, Comic Sans')
    expect(out).toContain('<u>')
    expect(out).toContain('href="https://example.org/a?b=1&amp;c=2"')
  })

  it('refuses a style value or link that could carry markup or script', () => {
    const out = html({ type: 'text', text: 'x', marks: [{ type: 'textStyle', attrs: { color: 'red;background:url(x)', fontFamily: '"><script>' } }, { type: 'link', attrs: { href: 'javascript:alert(1)' } }] })
    expect(out).not.toContain('style=')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('javascript:')
    expect(html({ type: 'text', text: '<img src=x onerror=alert(1)>' })).toContain('&lt;img')
  })
})

describe('LaTeX and BibTeX', () => {
  const sources = ensureCiteKeys([smith, wong, trio]).sources
  const d = doc(para(text('See '), cite('smith2024', 'p. 3'), text(' and 50% of $x_1$ & more '), cite('wong2021'), text('.')))

  it('writes \\cite with a locator and escapes text but not math', () => {
    const { tex, cited } = docToLatex(d)
    expect(tex).toContain('\\cite[p. 3]{smith2024}')
    expect(tex).toContain('\\cite{wong2021}')
    expect(tex).toContain('50\\%')
    expect(tex).toContain('\\&')
    expect(tex).toContain('$x_1$')
    expect(cited).toEqual(['smith2024', 'wong2021'])
  })

  it('BibTeX holds only what was cited and every \\cite has an entry', () => {
    const { tex, cited } = docToLatex(d)
    const byKey = sourcesByKey(sources)
    const bib = toBibtex(cited.map((k) => byKey.get(k)!))
    expect(bibKeys(bib).sort()).toEqual(['smith2024', 'wong2021'])
    expect(bib).not.toContain('adams2019')
    expect(verifyCitations([tex], bib)).toEqual({ cited: ['smith2024', 'wong2021'], missing: [], unused: [] })
  })

  it('verifyCitations reports a key with no entry', () => {
    const v = verifyCitations(['\\cite{ghost1}'], toBibtex([smith].map((s) => ({ ...s, citeKey: 'smith2024' }))))
    expect(v.missing).toEqual(['ghost1'])
    expect(v.unused).toEqual(['smith2024'])
  })

  it('collectCitedKeys keeps first-appearance order without repeats', () => {
    expect(collectCitedKeys(doc(para(cite('b1'), cite('a1'), cite('b1'))))).toEqual(['b1', 'a1'])
  })
})

describe('Structure mode', () => {
  const d = doc(
    para(text('Opening line before any heading. '), cite('wong2021'), text(' Second opening line.')),
    { type: 'heading', attrs: { level: 2 }, content: [text('Method')] },
    para(text('We ran it. '), cite('smith2024', 'p. 2'), text(' It worked.')),
  )

  it('offers prose before the first heading as a lead section', () => {
    const spaces = getParagraphWorkspaces(d)
    expect(spaces[0].headingId).toBe('lead')
    expect(spaces[0].level).toBe(0)
    expect(spaces[0].sentences.length).toBeGreaterThan(0)
    expect(spaces.some((s) => s.title === 'Method')).toBe(true)
  })

  it('leaves a paragraph that was not edited exactly as it was, formatting included', () => {
    const styled = text('We ran it. It worked.', [{ type: 'textStyle', attrs: { color: '#067044' } } as never])
    const d2 = doc({ type: 'heading', attrs: { level: 2 }, content: [text('Method')] }, { type: 'paragraph', attrs: { textAlign: 'center' }, content: [styled] })
    const method = getParagraphWorkspaces(d2)[0]
    expect(JSON.stringify(updateParagraphSentences(d2, method.sentences))).toBe(JSON.stringify(d2))
  })

  it('keeps citations when sentences are edited and re-applied', () => {
    const method = getParagraphWorkspaces(d).find((s) => s.title === 'Method')!
    const edited = method.sentences.map((s, i) => (i === 0 ? { ...s, text: 'We ran the experiment twice.' } : s))
    const out = updateParagraphSentences(d, edited)
    expect(JSON.stringify(out)).toContain('"citeKey":"smith2024"')
    expect(JSON.stringify(out)).toContain('"locator":"p. 2"')
    expect(JSON.stringify(out)).toContain('We ran the experiment twice.')
    expect(JSON.stringify(out)).toContain('"citeKey":"wong2021"')
  })
})

describe('writing into an emptied section', () => {
  const doc: TipTapDoc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Intro' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Only sentence.' }] },
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Next' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Keep me.' }] },
    ],
  }

  it('emptying a section keeps its heading, and fillEmptySection writes into it again', () => {
    const [intro] = getParagraphWorkspaces(doc)
    const emptied = applySectionSentences(doc, intro, [])
    expect(emptied.content[0].type).toBe('heading')
    const sections = getParagraphWorkspaces(emptied)
    expect(sections.find((s) => s.headingId === 'heading-0')?.sentences).toHaveLength(0)
    const filled = fillEmptySection(emptied, 'heading-0', 'A new sentence [@smith2024].')
    expect(getParagraphWorkspaces(filled)[0].sentences[0].text).toContain('A new sentence')
    expect(filled.content).toHaveLength(emptied.content.length)
    expect(getParagraphWorkspaces(filled)[0].sentences[0].text).toContain('[@smith2024]')
  })

  it('makes a paragraph when the heading has none, and ignores unknown sections', () => {
    const bare: TipTapDoc = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Only a heading' }] }] }
    const filled = fillEmptySection(bare, 'heading-0', 'Now there is text.')
    expect(filled.content.map((n) => n.type)).toEqual(['heading', 'paragraph'])
    expect(fillEmptySection(bare, 'heading-9', 'x')).toBe(bare)
    expect(fillEmptySection(bare, 'heading-0', '   ')).toBe(bare)
  })
})
