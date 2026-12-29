/**
 * 同议题旁路文件（neighbors/）：紧凑编码写出 → 标注页还原，必须与引擎直接算出的结果一致；旁路文件被改动要查得出来。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { alignStudyFrames, studyFrameFromCommunity } from 'scholar-meta'
import type { EvidenceCommunityWork, EvidenceConcept } from 'scholar-meta'
import { checkNeighbors } from './lib/check-export.js'
import { NEIGHBOR_LIMIT, buildNeighbors, serializeNeighbors } from './lib/export-neighbors.js'
import type { SuggestionFiles } from './lib/export-core.js'
import { inflateNeighborRow } from '../site/src/neighbors.js'

const AT = '2026-11-28T00:00:00.000Z'
const concept = (id: string, en: string, zh: string, broader: string[] = []): EvidenceConcept => ({ id, facet: id.split(':')[1]!.split('/')[0] as EvidenceConcept['facet'], label: { en, zh }, aliases: [], broader, status: 'active' })
const CONCEPTS: EvidenceConcept[] = [
  concept('c:intervention/stimulants', 'Stimulants', '兴奋剂'),
  concept('c:intervention/methylphenidate', 'Methylphenidate', '哌甲酯', ['c:intervention/stimulants']),
  concept('c:intervention/amphetamine', 'Amphetamine', '安非他明', ['c:intervention/stimulants']),
  concept('c:population/children', 'Children', '儿童'),
  concept('c:outcome/adhd-symptoms', 'ADHD symptoms', 'ADHD 症状'),
  concept('c:outcome/executive-function', 'Executive function', '执行功能'),
]
const work = (id: string, title: string, tags: string[], publication_type = 'article', design: string | null = null): EvidenceCommunityWork => ({
  work_id: id, aliases: [], tags: tags.map((label) => ({ tag_key: label.toLowerCase(), label, state: 'present', decided_by: 'contributor', support: {}, last_changed: AT })),
  card: { id: null, doi: null, pmid: null, title, year: 2024, authors: [], venue: null, publication_type, topics: [], keywords: [], mesh: [], abstract: null, language: 'en', cited_by_count: 0, is_open_access: null, oa_url: null, is_retracted: false },
  pending: [], rows: [], unsure: 0, updated_at: AT,
  // 研究设计走设计裁决（要原文出处），不是普通标签
  facets: design ? { design: { value: design, decision: { state: 'accepted' }, locators: [] } } : {},
}) as unknown as EvidenceCommunityWork
const WORKS = [
  work('doi:a', 'MPH trial', ['Children', 'Methylphenidate', 'ADHD symptoms'], 'article', 'rct'),
  work('doi:b', 'Another MPH trial', ['Children', 'Methylphenidate', 'ADHD symptoms'], 'article', 'rct'),
  work('doi:c', 'Amphetamine trial', ['Children', 'Amphetamine', 'ADHD symptoms']),
  work('doi:d', 'Review', ['Children', 'Methylphenidate'], 'review'),
]
// 模型建议给 d 加一个词表外的标签：还原时它的名字从这一行的 terms 取
const SUGGESTIONS: SuggestionFiles = { shards: new Map([['suggestions/xx.jsonl', [{ work_id: 'doi:d', models: [{ id: 'm', version: '1', tags: [{ tag_key: 'rating scales', label: 'Rating scales', confidence: 0.9 }] }] }]]]), index: { counts: { works: 1, suggestions: 1, models: { m: 1 } }, shards: [] } }

// @spec SMT-NEIGHBOR-001
test('⑦ 同议题旁路文件：写出再还原 ＝ 引擎直接算的结果（只少了两边的原文标签）；与作品顺序无关', () => {
  const files = buildNeighbors(WORKS, SUGGESTIONS, CONCEPTS)
  const rows = [...files.shards.values()].flat()
  assert.equal(rows.length, 4)
  const frames = WORKS.map((w) => studyFrameFromCommunity(w, CONCEPTS, { suggestions: w.work_id === 'doi:d' ? [{ label: 'Rating scales' }] : [] }))
  for (const row of rows) {
    const back = inflateNeighborRow(JSON.parse(JSON.stringify(row)), CONCEPTS)
    const direct = alignStudyFrames(frames.find((f) => f.work_id === row.work_id)!, frames, CONCEPTS, { limit: NEIGHBOR_LIMIT })
    // 旁路文件不存两边的原文标签与共享列表（页面不用），其余逐项一致
    const expected = { ...direct, neighbors: direct.neighbors.map((x) => ({ ...x, shared_topics: [], shared_tags: [], slots: x.slots.map((s) => ({ ...s, seed: [], other: [] })) })) }
    assert.deepEqual(back, expected, row.work_id)
  }
  const a = rows.find((r) => r.work_id === 'doi:a')!
  // 五位依次是研究对象、干预、对照、结局、设计：b 同为试验（e）；c 标题叫「trial」，引擎 0.6.9 起认作原始研究，与试验同档（b）；d 是综述对试验（n）
  assert.deepEqual([a.counts, a.neighbors.map((x) => [x.w, x.r, x.m])], [{ core: 1, near: 2, related: 0 }, [['doi:b', 'core', 'eeuee'], ['doi:c', 'near', 'ebueb'], ['doi:d', 'near', 'eeuun']]])
  assert.deepEqual([files.index.format, files.index.counts], [1, { works: 4, with_two_groups: 4, with_core: 2, queued: 2 }])
  // 词表里的概念不存名字（页面从 concepts.json 取）
  assert.ok(rows.every((r) => Object.keys(r.terms).every((k) => !k.startsWith('c:'))))
  const again = buildNeighbors([...WORKS].reverse(), SUGGESTIONS, CONCEPTS)
  assert.deepEqual([...again.shards.entries()].map(([p, r]) => [p, serializeNeighbors(r)]), [...files.shards.entries()].map(([p, r]) => [p, serializeNeighbors(r)]))
})

// @spec SMT-NEIGHBOR-001
test('⑦c 三十篇的池（够数，「人人都有」的概念会被拿掉、整池入口会跳过不可能进圈的对）：每一行仍 ＝ 逐篇直接算的结果', () => {
  // 每个概念的占比要压在两成以下，否则连它也算「人人都有」，一个邻居都剩不下：干预、结局各配七个
  const interventions = ['Methylphenidate', 'Amphetamine', 'Atomoxetine', 'Guanfacine', 'Neurofeedback', 'Exercise', 'Parent training']
  const outcomes = ['ADHD symptoms', 'Executive function', 'Sleep', 'Anxiety', 'Quality of life', 'Academic performance', 'Adverse events']
  const slug = (x: string) => x.toLowerCase().replace(/ /g, '-')
  const POOL_CONCEPTS: EvidenceConcept[] = [concept('c:population/children', 'Children', '儿童'), ...interventions.map((x) => concept(`c:intervention/${slug(x)}`, x, x)), ...outcomes.map((x) => concept(`c:outcome/${slug(x)}`, x, x))]
  // 「Children」每篇都有（人人都有）；干预与结局按编号轮换，每隔几篇缺一组，留出不是邻居的对
  const pool = Array.from({ length: 30 }, (_, i) => work(`doi:p${String(i).padStart(2, '0')}`, i % 11 === 0 ? `Review ${i}` : `Trial ${i}`,
    ['Children', ...(i % 5 === 4 ? [] : [interventions[i % 7]!]), ...(i % 4 === 3 ? [] : [outcomes[(i * 3) % 7]!])], i % 11 === 0 ? 'review' : 'article', i % 11 === 0 ? null : i % 2 === 0 ? 'rct' : null))
  const none: SuggestionFiles = { ...SUGGESTIONS, shards: new Map() }
  const rows = [...buildNeighbors(pool, none, POOL_CONCEPTS).shards.values()].flat()
  assert.equal(rows.length, 30)
  const frames = pool.map((w) => studyFrameFromCommunity(w, POOL_CONCEPTS, { suggestions: [] }))
  let neighbours = 0
  let notNeighbours = 0
  for (const row of rows) {
    const direct = alignStudyFrames(frames.find((f) => f.work_id === row.work_id)!, frames, POOL_CONCEPTS, { limit: NEIGHBOR_LIMIT })
    const expected = { ...direct, neighbors: direct.neighbors.map((x) => ({ ...x, shared_topics: [], shared_tags: [], slots: x.slots.map((s) => ({ ...s, seed: [], other: [] })) })) }
    assert.deepEqual(inflateNeighborRow(JSON.parse(JSON.stringify(row)), POOL_CONCEPTS), expected, row.work_id)
    neighbours += direct.neighbors.length
    notNeighbours += 29 - direct.neighbors.length
  }
  // 池子不能太稀也不能太满，否则这条测试什么也没验
  assert.ok(neighbours > 30 && notNeighbours > 30, `邻居 ${neighbours} 对，不是邻居 ${notNeighbours} 对`)
})

// @spec SMT-NEIGHBOR-002
test('⑦b 同议题旁路文件的检查：改了一片、多一片、缺索引、坏行、同一篇出现两次，都报', () => {
  const dir = mkdtempSync(join(tmpdir(), 'smt-neighbors-'))
  const files = buildNeighbors(WORKS, SUGGESTIONS, CONCEPTS)
  const write = () => {
    rmSync(join(dir, 'neighbors'), { recursive: true, force: true })
    mkdirSync(join(dir, 'neighbors'), { recursive: true })
    for (const [path, rows] of files.shards) writeFileSync(join(dir, path), serializeNeighbors(rows), 'utf8')
    writeFileSync(join(dir, 'neighbors.json'), JSON.stringify(files.index), 'utf8')
  }
  write()
  assert.deepEqual(checkNeighbors(dir), [])
  const [path, rows] = [...files.shards.entries()][0]!
  writeFileSync(join(dir, path), serializeNeighbors(rows).replace('"core"', '"near"'), 'utf8')
  assert.ok(checkNeighbors(dir).some((p) => p.what.includes('sha256')))
  write()
  writeFileSync(join(dir, 'neighbors', 'zz.jsonl'), '', 'utf8')
  assert.ok(checkNeighbors(dir).some((p) => p.what.includes('not listed')))
  write()
  writeFileSync(join(dir, path), serializeNeighbors(rows).replace(/"m":"[ebnu]{5}"/, '"m":"x"'), 'utf8')
  assert.ok(checkNeighbors(dir).some((p) => p.what === 'bad neighbor row'))
  write()
  writeFileSync(join(dir, path), serializeNeighbors([...rows, rows[0]!]), 'utf8')
  assert.ok(checkNeighbors(dir).some((p) => p.what.includes('appears twice')))
  write()
  // 行放错片：页面按哈希找片，会说成「没有」
  const [other] = [...files.shards.keys()].filter((p) => p !== path)
  if (other) {
    writeFileSync(join(dir, other), serializeNeighbors([...files.shards.get(other)!, ...rows]), 'utf8')
    writeFileSync(join(dir, path), '', 'utf8')
    assert.ok(checkNeighbors(dir).some((p) => p.what.includes('belongs in')))
  }
  write()
  writeFileSync(join(dir, path), serializeNeighbors(rows).replace(/"cells":\[\[\d+,/, '"cells":[[99,'), 'utf8')
  assert.ok(checkNeighbors(dir).some((p) => p.what === 'bad neighbor row'))
  rmSync(join(dir, 'neighbors.json'))
  assert.ok(checkNeighbors(dir).some((p) => p.what.includes('missing')))
  rmSync(dir, { recursive: true, force: true })
})

// @spec SMT-NEIGHBOR-003
test('⑦c 名片上外部索引的词按角色限定：MeSH 只进研究对象；关键词的结局只在这篇本来就有干预、又不是动物研究时才用；都标为模型来源', () => {
  const withCard = (id: string, keywords: string[], mesh: string[]) => { const w = work(id, id, []); Object.assign(w.card as object, { keywords, mesh }); return w }
  // 「ADHD symptoms」单独出现只算主题词，测试用一个具体的结局词
  const noIntervention = withCard('doi:k1', ['Executive function'], ['Children', 'Methylphenidate'])
  const withIntervention = withCard('doi:k2', ['Executive function', 'ADHD symptoms'], ['Children'])
  const rat = withCard('doi:k3', ['Executive function'], ['Rats', 'Animals'])
  const sugg = (ids: string[]): SuggestionFiles => ({ shards: new Map([['suggestions/xx.jsonl', ids.map((work_id) => ({ work_id, models: [{ id: 'm', version: '1', tags: [{ tag_key: 'methylphenidate', label: 'Methylphenidate', confidence: 0.9 }] }] }))]]), index: { counts: { works: 0, suggestions: 0, models: {} }, shards: [] } })
  const rows = [...buildNeighbors([noIntervention, withIntervention, rat, ...WORKS], sugg(['doi:k2', 'doi:k3']), CONCEPTS).shards.values()].flat()
  const slots = (id: string) => rows.find((r) => r.work_id === id)!.seed.slots
  // 没有干预：关键词里的结局不用；MeSH 里的药名不进干预组；MeSH 的人群词进研究对象
  assert.deepEqual([slots('doi:k1').outcome, slots('doi:k1').intervention, slots('doi:k1').subject.map((v) => [v.label, v.source])], [[], [], [['Children', 'model']]])
  // 打标签器给了干预：关键词里的结局用上，标为模型来源
  assert.deepEqual(slots('doi:k2').outcome.map((v) => [v.label, v.source]), [['Executive function', 'model']]) // 主题词「ADHD symptoms」不当结局
  // 动物研究：不从关键词取结局
  assert.deepEqual(slots('doi:k3').outcome, [])
})

// @spec SMT-NEIGHBOR-004
test('⑦d 读摘要判角色的模型给了答案：干预、对照、研究对象只用它的（打标签器与外部索引的人群词不再算），结局取并集', () => {
  const w = work('doi:r', 'Atomoxetine vs methylphenidate', [])
  Object.assign(w.card as object, { mesh: ['Child'], keywords: [] })
  const concepts = [...CONCEPTS, concept('c:intervention/atomoxetine', 'Atomoxetine', '托莫西汀'), concept('c:population/adults', 'Adults', '成人', [])]
  const tags = (labels: string[]) => labels.map((label) => ({ tag_key: label.toLowerCase(), label, confidence: 0.8 }))
  const sugg = (models: Array<{ id: string; labels: string[] }>): SuggestionFiles => ({ shards: new Map([['suggestions/xx.jsonl', [{ work_id: 'doi:r', models: models.map((m) => ({ id: m.id, version: '1', tags: tags(m.labels) })) }]]]), index: { counts: { works: 0, suggestions: 0, models: {} }, shards: [] } })
  const keys = (files: ReturnType<typeof buildNeighbors>) => {
    const s = [...files.shards.values()].flat().find((r) => r.work_id === 'doi:r')!.seed.slots
    return Object.fromEntries((['subject', 'intervention', 'comparison', 'outcome'] as const).map((k) => [k, s[k].map((v) => v.concept_id ?? v.key).sort()]))
  }
  const tagger = { id: 'smt-vocabulary', labels: ['Methylphenidate', 'Atomoxetine', 'Children', 'ADHD symptoms'] }
  // 没有角色模型：打标签器把两种药都放进干预
  assert.deepEqual(keys(buildNeighbors([w], sugg([tagger]), concepts)).intervention, ['c:intervention/atomoxetine', 'c:intervention/methylphenidate'])
  // 有角色模型：哌甲酯是对照，研究对象是成人；打标签器的结局与角色模型的结局取并集
  const roles = { id: 'smt-abstract-roles', labels: ['Atomoxetine', 'vs Methylphenidate', 'Adults', 'Executive function'] }
  assert.deepEqual(keys(buildNeighbors([w], sugg([tagger, roles]), concepts)), {
    subject: ['c:population/adults'], intervention: ['c:intervention/atomoxetine'], comparison: ['c:intervention/methylphenidate'],
    outcome: ['c:outcome/adhd-symptoms', 'c:outcome/executive-function'],
  })
  // 角色模型读了、干预为空（这篇没有检验干预）：打标签器的药不再算；它没给研究对象：照旧用打标签器与 MeSH 的
  const noIv = { id: 'smt-abstract-roles', labels: ['Executive function'] }
  assert.deepEqual(keys(buildNeighbors([w], sugg([tagger, noIv]), concepts)), {
    subject: ['c:population/children'], intervention: [], comparison: [], outcome: ['c:outcome/adhd-symptoms', 'c:outcome/executive-function'],
  })
  // 角色模型没读这篇（别的作品它读了）：打标签器给了两种药 ⇒ 分不清角色，干预不算；只给一种 ⇒ 照旧
  const other = work('doi:o', 'Other', [])
  const two = (labels: string[]): SuggestionFiles => ({ shards: new Map([['suggestions/xx.jsonl', [
    { work_id: 'doi:r', models: [{ id: 'smt-vocabulary', version: '1', tags: tags(labels) }] },
    { work_id: 'doi:o', models: [{ id: 'smt-abstract-roles', version: '1', tags: tags(['Atomoxetine']) }] },
  ]]]), index: { counts: { works: 0, suggestions: 0, models: {} }, shards: [] } })
  assert.deepEqual(keys(buildNeighbors([w, other], two(['Methylphenidate', 'Atomoxetine', 'ADHD symptoms']), concepts)).intervention, [])
  assert.deepEqual(keys(buildNeighbors([w, other], two(['Methylphenidate', 'ADHD symptoms']), concepts)).intervention, ['c:intervention/methylphenidate'])
  // 语料里没有角色模型：照旧
  assert.deepEqual(keys(buildNeighbors([w], sugg([tagger]), concepts)).intervention, ['c:intervention/atomoxetine', 'c:intervention/methylphenidate'])
})

// @spec SMT-EXPORT-017
test('⑦d 邻居行的体积：固定夹具里每行、平均都不超过钉住的上限——改代码让它变胖就红', () => {
  // 一百二十篇试验，圈子都填满：每行的邻居数到上限，体积只由编码方式决定
  const outcomes = Array.from({ length: 12 }, (_, i) => `Outcome ${i}`)
  const concepts = [concept('c:population/children', 'Children', '儿童'), ...outcomes.map((x, i) => concept(`c:outcome/o${i}`, x, x)),
    ...Array.from({ length: 6 }, (_, i) => concept(`c:intervention/i${i}`, `Drug ${i}`, `Drug ${i}`))]
  const pool = Array.from({ length: 120 }, (_, i) => work(`doi:10.1000/pool.${String(i).padStart(4, '0')}`, `Trial ${i}`, ['Children', `Drug ${i % 6}`, outcomes[i % 12]!], 'article', 'rct'))
  const rows = [...buildNeighbors(pool, { ...SUGGESTIONS, shards: new Map() }, concepts).shards.values()].flat()
  const bytes = rows.map((r) => Buffer.byteLength(serializeNeighbors([r])))
  assert.equal(rows.length, pool.length)
  assert.ok(rows.every((r) => r.neighbors.length === NEIGHBOR_LIMIT), '圈子没填满，这条量不出最坏情形')
  // 现在最大一行 3324 字节。引擎多给了字段、有意加了内容才改这个数
  assert.ok(Math.max(...bytes) <= 3400, `最大的一行 ${Math.max(...bytes)} 字节，超过 3400`)
})
