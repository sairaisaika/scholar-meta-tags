/**
 * 特征测试（只钉现状，不带规格标记）：结构闸与导出检查，在每条规则各坏一处时报出来的问题清单——位置、文字、先后都钉住。
 * 做法：冻结夹具仓摆好账本并导出一次（本身零问题），每一例拷一份、改坏一处、跑检查，把清单存进快照。
 * 末尾两例一次改坏好几处，钉的是不同规则之间的先后。只追加闸（`--append-only`）另有测试（ledger.feature），这里不重复。
 * 快照在 `check-problems.snap.json`；有意改了规则或文字，就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件，并在提交里说明。
 */
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FROZEN_DAY, FROZEN_T0, FROZEN_WORKS, buildFrozenLedger, matchSnapshot } from './lib/test-fixtures.js'
import { sha256, workShard } from './lib/store.js'
import { runExport } from './lib/export-run.js'
import { MAX_FILE_BYTES, checkRepo } from './lib/check-data.js'
import { checkExport } from './lib/check-export.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'check-problems.snap.json')
const { WA, WB } = FROZEN_WORKS
let base = ''
before(async () => {
  base = await buildFrozenLedger()
  delete process.env.SMT_MAINTAINERS
  delete process.env.GITHUB_REPOSITORY
  runExport({ root: base, out: 'export/v1', now: new Date(FROZEN_T0 + 40 * FROZEN_DAY), sourceCommit: '0123456789abcdef0123456789abcdef01234567', repository: 'https://example.org/frozen' })
})
/** 拷一份夹具仓（连同导出） */
const copy = (): string => { const root = mkdtempSync(join(tmpdir(), 'smt-broken-')); cpSync(base, root, { recursive: true }); return root }
const read = (root: string, rel: string) => readFileSync(join(root, rel), 'utf8')
const write = (root: string, rel: string, text: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text) }
const edit = (root: string, rel: string, fn: (text: string) => string) => { const old = read(root, rel); const text = fn(old); assert.notEqual(text, old, `${rel} 没改动`); write(root, rel, text) }
const add = (root: string, rel: string, ...rows: unknown[]) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); appendFileSync(join(root, rel), rows.map((r) => `${typeof r === 'string' ? r : JSON.stringify(r)}\n`).join('')) }
const editJson = <T>(root: string, rel: string, fn: (v: T) => void) => edit(root, rel, (t) => { const v = JSON.parse(t) as T; fn(v); return `${JSON.stringify(v, null, 2)}\n` })
const firstLine = (root: string, rel: string) => JSON.parse(read(root, rel).split('\n')[0]!) as Record<string, any>
type Case = [name: string, breakIt: (root: string) => void]
/** JSON 解析器报错的原话随 Node 版本变，不是本仓的文字：换成占位再比（「不是对象」是本仓自己的话，照留） */
const steady = (what: string) => what.replace(/^unparsable JSONL line \((?!not_an_object\)).*\)$/, 'unparsable JSONL line (<解析器的原话>)')

const concept = (id: string, over: Record<string, unknown> = {}) => ({ id, facet: id.slice(2, id.indexOf('/')), label: { zh: id, en: id }, aliases: [], broader: [], mappings: {}, default_kind: null, default_higher_is_better: null, status: 'active', replaced_by: null, ...over })
const OUTCOMES = 'vocab/concepts/outcome.jsonl'
const LEDGER = 'data/assertions/2026/03.jsonl'
const CANDS = 'data/model-candidates/smt-abstract-effects-m1.json'
const estimate = { outcome: 'x', comparison: null, timepoint: null, metric: 'smd', value: 0.1, ci_low: null, ci_high: null, n: null, p_value: null, higher_is_better: null, direction: null }
const candidates = (items: unknown, over: Record<string, unknown> = {}) => `${JSON.stringify({ format: 1, model: { id: 'smt-abstract-effects', version: 'm1' }, items, ...over })}\n`

const REPO_CASES: Case[] = [
  ['词表·研究设计的取值与引擎不同', (r) => editJson<{ facets: { design: { values: string[] } } }>(r, 'vocab/facets.json', (v) => { v.facets.design.values.reverse() })],
  ['概念·没有 id', (r) => add(r, OUTCOMES, { facet: 'outcome' })],
  ['概念·id 重复', (r) => add(r, OUTCOMES, firstLine(r, OUTCOMES))],
  ['概念·id 不成形', (r) => add(r, OUTCOMES, concept('c:outcome/Bad_ID'))],
  ['概念·id 与分面对不上', (r) => add(r, OUTCOMES, concept('c:outcome/misfiled', { facet: 'population' }))],
  ['概念·停用却没有替代', (r) => add(r, OUTCOMES, concept('c:outcome/retired', { status: 'deprecated' }))],
  ['概念·替代指向不存在的', (r) => add(r, OUTCOMES, concept('c:outcome/retired', { status: 'deprecated', replaced_by: 'c:outcome/nowhere' }))],
  ['概念·上位指向不存在的', (r) => add(r, OUTCOMES, concept('c:outcome/orphan', { broader: ['c:outcome/nowhere'] }))],
  ['概念·上位成环', (r) => add(r, OUTCOMES, concept('c:outcome/loop-a', { broader: ['c:outcome/loop-b'] }), concept('c:outcome/loop-b', { broader: ['c:outcome/loop-a'] }))],
  ['概念·上位超过三层', (r) => add(r, OUTCOMES, ...[0, 1, 2, 3, 4].map((i) => concept(`c:outcome/deep-${i}`, i < 4 ? { broader: [`c:outcome/deep-${i + 1}`] } : {})))],
  ['概念·上位跨分面', (r) => add(r, OUTCOMES, concept('c:outcome/crossing', { broader: ['c:population/adults'] }))],
  ['概念·一个写法指向两个概念', (r) => add(r, OUTCOMES, concept('c:outcome/twin', { aliases: ['PSQI'] }))],
  ['标签词表·键没归一', (r) => editJson<{ tags: Record<string, unknown> }>(r, 'vocab/tags.json', (v) => { v.tags['Not Normalised'] = { label: 'Not Normalised', aliases: [] } })],
  ['标签词表·显示名对不上键', (r) => editJson<{ tags: Record<string, { label: string }> }>(r, 'vocab/tags.json', (v) => { v.tags.sleep!.label = 'Insomnia' })],
  ['标签词表·别名不是数组', (r) => editJson<{ tags: Record<string, { aliases: unknown }> }>(r, 'vocab/tags.json', (v) => { v.tags.sleep!.aliases = 'sleeping' })],
  ['标签词表·别名归一不了', (r) => editJson<{ tags: Record<string, { aliases: unknown[] }> }>(r, 'vocab/tags.json', (v) => { v.tags.sleep!.aliases = ['   ', 7] })],
  ['标签词表·一个写法指向两个标签', (r) => editJson<{ tags: Record<string, { aliases: unknown[] }> }>(r, 'vocab/tags.json', (v) => { v.tags.sleep!.aliases = ['Adult'] })],
  ['候选·不是 JSON', (r) => write(r, CANDS, '{oops')],
  ['候选·格式号不对', (r) => write(r, CANDS, candidates([], { format: 2 }))],
  ['候选·模型不成形', (r) => write(r, CANDS, candidates([], { model: { id: 'Bad Id', version: 'm1' } }))],
  ['候选·items 不是数组', (r) => write(r, CANDS, candidates({}))],
  ['候选·逐条：不认识的作品、重复、摘要指纹、条数、数值', (r) => write(r, CANDS, candidates([
    { work_id: 'doi:10.1000/unknown', abstract_sha256: 'a'.repeat(64), estimates: [estimate] },
    { work_id: WA, abstract_sha256: 'a'.repeat(64), estimates: [estimate] }, { work_id: WA, abstract_sha256: 'a'.repeat(64), estimates: [estimate] },
    { work_id: WB, abstract_sha256: 'short', estimates: [estimate] }, { work_id: FROZEN_WORKS.WD, abstract_sha256: 'a'.repeat(64), estimates: [] },
    { work_id: FROZEN_WORKS.WF, abstract_sha256: 'a'.repeat(64), estimates: [{ ...estimate, metric: 'or', value: -1, ci_low: 2, ci_high: 1, n: 1.5, p_value: 2, higher_is_better: 'yes', direction: 'sideways', outcome: '', extra: 1 }, 'x', { ...estimate, ci_low: 0 }] },
  ]))],
  ['文件·到了 50 MB', (r) => { write(r, 'data/big.bin', ''); truncateSync(join(r, 'data', 'big.bin'), MAX_FILE_BYTES) }],
  ['文件·有邮箱', (r) => add(r, 'data/REDACTIONS.md', '- contact someone@example.org')],
  ['文件·JSON 里用转义写的邮箱', (r) => write(r, 'config/extra.json', '{"note":"someone\\u0040example.org"}\n')],
  ['文件·贡献包目录里有邮箱', (r) => write(r, 'imports/notes.txt', 'mail someone@example.org\n')],
  ['账本·断言目录里不认识的文件名', (r) => write(r, 'data/assertions/2026/extra.jsonl', '')],
  ['账本·坏行（不是 JSON、不是对象）', (r) => add(r, LEDGER, '{oops', '[1,2]')],
  ['账本·断言没有 by', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'a_00000000000000000001', by: null })],
  ['账本·模型断言缺版本', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'a_00000000000000000002', by: { kind: 'model', id: 'Bad Model', tier: 'contributor' } })],
  ['账本·账号不成形', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'a_00000000000000000003', by: { kind: 'person', id: 'alice', tier: 'contributor' } })],
  ['账本·不认识的层级', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'a_00000000000000000004', by: { kind: 'person', id: 'gh:1', tier: 'wizard' } })],
  ['账本·断言编号不成形', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'A_1' }, { ...firstLine(r, LEDGER), id: 7 })],
  ['账本·作品键不成形', (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'a_00000000000000000005', work_id: 'doi:10.1000/UPPER' }, { ...firstLine(r, LEDGER), id: 'a_00000000000000000006', work_id: 'isbn:1' })],
  ['账本·同一个编号出现两次', (r) => add(r, 'data/assertions/2026/04.jsonl', firstLine(r, LEDGER))],
  ['登录名快照·账号不成形、没有登录名', (r) => add(r, 'data/actors.jsonl', { id: 'redacted:0123456789ab', login: 'x' }, { id: 'gh:5', login: '' }, { login: 'nobody' })],
  ['标准答案·逐项', (r) => add(r, 'data/gold/gold.jsonl', { work_id: 'isbn:1', tags: [], by: 'gh:9', at: '2026-03-02T00:00:00Z' }, { work_id: WA, tags: ['ok', '   '], design: 'astrology', by: 'model:reader', at: 'yesterday' }, { work_id: WA, tags: 'adhd', by: 'gh:9', at: '2026-03-02T00:00:00Z' })],
  ['模型参考标注·逐项', (r) => add(r, 'data/model-reference/reader.jsonl', { work_id: 'isbn:1', tags: [], by: 'model:reader', at: '2026-03-02T00:00:00Z' }, { work_id: WA, tags: ['adhd', 'not in vocabulary'], design: 'rct', by: 'gh:9', at: 'yesterday' }, { work_id: WA, tags: [7], by: 'model:reader', at: '2026-03-02T00:00:00Z' })],
  ['名片·带摘要、没有作品键、作品键不成形', (r) => { const w = firstLine(r, `data/works/${workShard(WA)}.jsonl`); add(r, `data/works/${workShard(WA)}.jsonl`, { ...w, card: { ...w.card, abstract: 'text' } }, { ...w, work_id: undefined }, { ...w, work_id: 'pmid:0123' }) }],
  ['几处一起坏：不同规则之间的先后', (r) => {
    add(r, OUTCOMES, concept('c:outcome/retired', { status: 'deprecated' }))
    editJson<{ facets: { design: { values: string[] } } }>(r, 'vocab/facets.json', (v) => { v.facets.design.values.pop() })
    editJson<{ tags: Record<string, { label: string }> }>(r, 'vocab/tags.json', (v) => { v.tags.sleep!.label = 'Insomnia' })
    write(r, CANDS, candidates({}))
    add(r, 'data/actors.jsonl', { id: 'x', login: 'x' })
    add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'bad' })
    add(r, 'data/REDACTIONS.md', 'someone@example.org')
    add(r, 'data/gold/gold.jsonl', '{oops')
    write(r, 'imports/notes.txt', 'someone@example.org\n')
    write(r, 'config/extra.json', '{"note":"someone\\u0040example.org"}\n')
  }],
]

const EX = 'export/v1'
const manifestOf = (r: string) => JSON.parse(read(r, `${EX}/manifest.json`)) as { shards: Array<{ path: string; bytes: number; sha256: string; works: number }> }
const shardOf = (r: string, kind: 'works' | 'suggestions' | 'neighbors', work = WA) => `${EX}/${kind}/${workShard(work)}.jsonl`
/** 改了旁路分片之后，把索引里它的校验码改成对得上的（这样只剩想钉的那一条规则在报） */
const rehash = (r: string, kind: 'suggestions' | 'neighbors', work = WA) => editJson<{ shards: Array<{ path: string; sha256: string }> }>(r, `${EX}/${kind}.json`, (v) => { v.shards.find((s) => s.path === `${kind}/${workShard(work)}.jsonl`)!.sha256 = sha256(readFileSync(join(r, shardOf(r, kind, work)))) })
const editLine = (r: string, rel: string, fn: (row: Record<string, any>) => void) => edit(r, rel, (t) => { const lines = t.split('\n'); const row = JSON.parse(lines[0]!) as Record<string, any>; fn(row); lines[0] = JSON.stringify(row); return lines.join('\n') })
const sideIndex = (kind: 'suggestions' | 'neighbors'): Case[] => [
  [`${kind}·索引不在`, (r) => rmSync(join(r, `${EX}/${kind}.json`))],
  [`${kind}·索引不是 JSON`, (r) => write(r, `${EX}/${kind}.json`, '{oops')],
  [`${kind}·索引列着的片不在`, (r) => rmSync(join(r, shardOf(r, kind)))],
  [`${kind}·片的校验码对不上`, (r) => add(r, shardOf(r, kind), '')],
  [`${kind}·片里有坏行`, (r) => { add(r, shardOf(r, kind), '{oops'); rehash(r, kind) }],
  [`${kind}·片里的行不成形`, (r) => { editLine(r, shardOf(r, kind), (row) => { delete row.work_id }); rehash(r, kind) }],
  [`${kind}·目录里有索引没列的文件`, (r) => write(r, `${EX}/${kind}/zz.jsonl`, '')],
  [`${kind}·索引的篇数对不上`, (r) => editJson<{ counts: { works: number }; shards: Array<{ works: number }> }>(r, `${EX}/${kind}.json`, (v) => { v.counts.works += 1; v.shards[0]!.works += 1 })],
]
const EXPORT_CASES: Case[] = [
  ['清单不在', (r) => rmSync(join(r, `${EX}/manifest.json`))],
  ['清单列着的分片不在', (r) => rmSync(join(r, shardOf(r, 'works')))],
  ['分片多了一个字节', (r) => add(r, shardOf(r, 'works'), '')],
  ['分片同长度改了一个字', (r) => edit(r, shardOf(r, 'works'), (t) => t.replace('"year":2020', '"year":2021'))],
  ['分片里有坏行', (r) => add(r, shardOf(r, 'works'), '{oops')],
  ['分片的行数与清单对不上（哈希与字节数都对）', (r) => { const rel = shardOf(r, 'works', FROZEN_WORKS.WE); write(r, rel, read(r, rel).repeat(2)); const bytes = readFileSync(join(r, rel)); editJson<ReturnType<typeof manifestOf>>(r, `${EX}/manifest.json`, (m) => { const s = m.shards.find((x) => rel.endsWith(x.path))!; s.bytes = bytes.length; s.sha256 = sha256(bytes) }) }],
  ['引擎读回有问题：作品行不成形', (r) => { const rel = shardOf(r, 'works', FROZEN_WORKS.WE); write(r, rel, '{"work_id":7}\n'); const bytes = readFileSync(join(r, rel)); editJson<ReturnType<typeof manifestOf>>(r, `${EX}/manifest.json`, (m) => { const s = m.shards.find((x) => rel.endsWith(x.path))!; s.bytes = bytes.length; s.sha256 = sha256(bytes) }) }],
  ['引擎读回有问题：绑定、概念、frame 文件不成形', (r) => { write(r, `${EX}/bindings.json`, '{}\n'); write(r, `${EX}/concepts.json`, '[{"id":7}]\n'); write(r, `${EX}/frames.json`, '"x"\n') }],
  ['绑定文件不在', (r) => rmSync(join(r, `${EX}/bindings.json`))],
  ['概念文件不在（候选数字无从比对，不另报一条）', (r) => rmSync(join(r, `${EX}/concepts.json`))],
  ['frame 文件不是 JSON', (r) => write(r, `${EX}/frames.json`, '{oops')],
  ['清单不是 JSON', (r) => write(r, `${EX}/manifest.json`, '{oops')],
  ['引擎不认这份清单：契约版本', (r) => edit(r, `${EX}/manifest.json`, (t) => t.replace(/"contract": "[^"]+"/, '"contract": "99.0.0"'))],
  ['引擎不认这份清单：导出版本', (r) => edit(r, `${EX}/manifest.json`, (t) => t.replace('"export_version": 1', '"export_version": 2'))],
  ...sideIndex('suggestions'),
  ['suggestions·片的条数与索引对不上', (r) => { editLine(r, shardOf(r, 'suggestions'), (row) => { row.models[0].tags.pop() }); rehash(r, 'suggestions') }],
  ['suggestions·索引的总条数对不上', (r) => editJson<{ counts: { suggestions: number } }>(r, `${EX}/suggestions.json`, (v) => { v.counts.suggestions += 1 })],
  ['suggestions·与账本对不上（导出之后账本又多了一条模型建议）', (r) => add(r, 'data/assertions/2026/04.jsonl', { ...JSON.parse(read(r, LEDGER).split('\n').find((l) => l.includes('"sample/1"'))!), id: 'a_00000000000000000009', work_id: WB, at: '2026-04-20T00:00:00.000Z' })],
  ...sideIndex('neighbors'),
  ['neighbors·行放错了片', (r) => { editLine(r, shardOf(r, 'neighbors'), (row) => { row.work_id = WB; row.seed.work_id = WB }); rehash(r, 'neighbors') }],
  ['neighbors·没列出的篇数对不上', (r) => { editLine(r, shardOf(r, 'neighbors'), (row) => { row.truncated = 5 }); rehash(r, 'neighbors') }],
  ['neighbors·对齐串、圈、地图格子不成形', (r) => { editLine(r, shardOf(r, 'neighbors'), (row) => { row.neighbors[0].m = 'xxxxx' }); rehash(r, 'neighbors') }],
  ['neighbors·同一篇出现两次', (r) => { const rel = shardOf(r, 'neighbors'); write(r, rel, read(r, rel).repeat(2)); rehash(r, 'neighbors') }],
  ['候选文件不在', (r) => rmSync(join(r, `${EX}/candidates.json`))],
  ['候选文件与仓里的对不上', (r) => edit(r, `${EX}/candidates.json`, (t) => t.replace('"estimates":2', '"estimates":3'))],
  ['导出里有邮箱', (r) => add(r, `${EX}/queues.json`, 'someone@example.org')],
  ['几处一起坏：不同规则之间的先后', (r) => {
    add(r, shardOf(r, 'works'), '')
    rmSync(join(r, shardOf(r, 'works', WB)))
    write(r, `${EX}/bindings.json`, '{}\n')
    write(r, `${EX}/suggestions/zz.jsonl`, '')
    add(r, shardOf(r, 'neighbors'), '')
    rmSync(join(r, `${EX}/candidates.json`))
    add(r, `${EX}/queues.json`, 'someone@example.org')
  }],
]

test('夹具仓与它的导出本身零问题（下面每一例报的都是改坏的那一处）', () => {
  assert.deepEqual(checkRepo(base), [])
  assert.deepEqual(checkExport(join(base, EX), base), [])
  assert.deepEqual(checkExport(join(base, EX)), [])
})

test('结构闸：每条规则各坏一处，问题清单的位置、文字、先后与快照相同', () => {
  const out: Record<string, unknown> = {}
  for (const [name, breakIt] of REPO_CASES) {
    const root = copy()
    breakIt(root)
    const problems = checkRepo(root).map((p) => ({ where: p.where, what: steady(p.what) }))
    assert.ok(problems.length > 0, `「${name}」改坏了却没有报`)
    out[name] = problems
    rmSync(root, { recursive: true, force: true })
  }
  matchSnapshot(SNAP, '结构闸', out)
})

test('导出检查：每条规则各坏一处，问题清单的位置、文字、先后与快照相同', () => {
  const out: Record<string, unknown> = {}
  for (const [name, breakIt] of EXPORT_CASES) {
    const root = copy()
    breakIt(root)
    const dir = join(root, EX)
    const problems = checkExport(dir, root).map((p) => ({ where: p.where === dir ? '<导出目录>' : p.where, what: steady(p.what) }))
    assert.ok(problems.length > 0, `「${name}」改坏了却没有报`)
    out[name] = problems
    rmSync(root, { recursive: true, force: true })
  }
  matchSnapshot(SNAP, '导出检查', out)
})
