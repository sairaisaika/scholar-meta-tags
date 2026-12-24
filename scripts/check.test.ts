/**
 * 结构闸：真实仓过；词表的坏情形逐条报；坏 JSONL、邮箱、摘要、坏 by.id 被抓到；导出目录哈希不对被抓到。
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import type { EvidenceConcept } from 'scholar-meta'
import { REPO_ROOT, listFiles } from './lib/store.js'
import { card, fakeOpenAlex, makeTempRepo } from './lib/test-fixtures.js'
import { checkConcepts, checkFacets } from './lib/check-vocab.js'
import { checkAnnotation, checkGoldRow, checkReferenceRow, checkRepo } from './lib/check-data.js'
import { checkExport } from './lib/check-export.js'
import { runExport } from './lib/export-run.js'
import { runSample } from './sample.js'

const concept = (id: string, over: Partial<EvidenceConcept> = {}): EvidenceConcept =>
  ({ id, facet: id.slice(2).split('/')[0] as EvidenceConcept['facet'], label: { en: id }, aliases: [], broader: [], status: 'active', replaced_by: null, ...over })

// @spec SMT-LEDGER-006
test('真实仓库通过结构闸', () => {
  assert.deepEqual(checkRepo(REPO_ROOT), [])
})

// @spec SMT-TAG-002
test('词表：id 重复、broader 指向不存在、成环、深度 > 3、deprecated 缺 replaced_by、design 与引擎常量不同', () => {
  const dup = checkConcepts([concept('c:outcome/a'), concept('c:outcome/a')])
  assert.ok(dup.some((p) => p.what === 'duplicate concept id'))
  const missing = checkConcepts([concept('c:outcome/a', { broader: ['c:outcome/zz'] })])
  assert.ok(missing.some((p) => /unknown c:outcome\/zz/.test(p.what)))
  const cycle = checkConcepts([concept('c:outcome/a', { broader: ['c:outcome/b'] }), concept('c:outcome/b', { broader: ['c:outcome/a'] })])
  assert.ok(cycle.some((p) => /cycle/.test(p.what)))
  const deep = checkConcepts([
    concept('c:outcome/a', { broader: ['c:outcome/b'] }), concept('c:outcome/b', { broader: ['c:outcome/c'] }),
    concept('c:outcome/c', { broader: ['c:outcome/d'] }), concept('c:outcome/d', { broader: ['c:outcome/e'] }), concept('c:outcome/e'),
  ])
  assert.ok(deep.some((p) => /deeper than 3/.test(p.what)))
  assert.deepEqual(checkConcepts([concept('c:outcome/a', { broader: ['c:outcome/b'] }), concept('c:outcome/b', { broader: ['c:outcome/c'] }), concept('c:outcome/c', { broader: ['c:outcome/d'] }), concept('c:outcome/d')]), [])
  const dep = checkConcepts([concept('c:outcome/a', { status: 'deprecated', replaced_by: null })])
  assert.ok(dep.some((p) => /replaced_by/.test(p.what)))
  assert.ok(checkConcepts([concept('c:outcome/a', { facet: 'population' })]).some((p) => /does not match facet/.test(p.what)))
  assert.equal(checkFacets({ facets: { design: { values: ['rct'] } } }).length, 1)
})

// @spec SMT-LEDGER-005
test('断言：by.id 形状；模型断言要 model_version', () => {
  const base = { id: 'a_0123456789abcdef0123', at: '', work_id: 'doi:10.1000/x', kind: 'tag', op: 'add', subject: 'tag:x', payload: { kind: 'tag', tag: 'x' }, note: null, source: {}, supersedes: null } as const
  assert.deepEqual(checkAnnotation({ ...base, by: { kind: 'person', id: 'gh:12', tier: 'contributor' } }, 'f:1'), [])
  assert.deepEqual(checkAnnotation({ ...base, by: { kind: 'person', id: 'redacted:0123456789ab', tier: 'contributor' } }, 'f:1'), [])
  assert.equal(checkAnnotation({ ...base, by: { kind: 'person', id: 'octocat', tier: 'contributor' } }, 'f:1').length, 1)
  assert.equal(checkAnnotation({ ...base, by: { kind: 'model', id: 'smt-vocab-keywords', tier: 'model', model_version: '2026-10' } }, 'f:1').length, 0)
  assert.equal(checkAnnotation({ ...base, by: { kind: 'model', id: 'smt-vocab-keywords', tier: 'model' } }, 'f:1').length, 1)
  assert.equal(checkAnnotation({ ...base, id: 'nope', by: { kind: 'person', id: 'gh:12', tier: 'contributor' } }, 'f:1').length, 1)
})

// @spec SMT-EXPORT-004, SMT-PRIVACY-001
test('数据文件：坏 JSONL 行、邮箱、名片带摘要都被抓到；导出分片哈希不对被抓到', () => {
  const root = makeTempRepo()
  mkdirSync(join(root, 'data', 'assertions', '2026'), { recursive: true })
  writeFileSync(join(root, 'data', 'assertions', '2026', '10.jsonl'), '{"id":"a_0123456789abcdef0123","work_id":"doi:10.1/x","by":{"kind":"person","id":"gh:1","tier":"contributor"}}\n{not json\n[1,2]\n')
  writeFileSync(join(root, 'data', 'works', '00.jsonl'), JSON.stringify({ work_id: 'doi:10.1/x', aliases: [], card: { title: 'x', abstract: 'leak' }, snapshot_at: '', snapshot_source: 'openalex' }) + '\n')
  writeFileSync(join(root, 'data', 'actors.jsonl'), JSON.stringify({ id: 'gh:1', login: 'someone', seen_at: '', contact: 'someone@example.org' }) + '\n')
  const problems = checkRepo(root)
  const whats = problems.map((p) => p.what)
  assert.ok(whats.some((w) => /unparsable JSONL/.test(w)))
  assert.ok(whats.some((w) => w === 'card.abstract must be null'))
  assert.ok(whats.some((w) => /email/.test(w)))
  assert.ok(problems.every((p) => !p.what.includes('someone@example.org'))) // 不印出完整地址

  const clean = makeTempRepo()
  const { outDir } = runExport({ root: clean, now: new Date(), sourceCommit: null, repository: '', maintainers: [] })
  assert.deepEqual(checkExport(outDir), [])
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ contract: '0.1.0', export_version: 1, license: 'CC0-1.0', shards: [{ path: 'works/zz.jsonl', bytes: 1, sha256: 'x', works: 1 }] }))
  const bad = checkExport(outDir)
  assert.ok(bad.some((p) => /missing/.test(p.what)))
  assert.ok(bad.some((p) => p.what === 'contract_mismatch'))
})

// @spec SMT-TAG-002
test('词表：研究框架要的两条——上位不跨分面、一个写法只指向一个概念（不分分面）', () => {
  const c = (id: string, en: string, broader: string[] = [], aliases: string[] = []): EvidenceConcept => ({ id, facet: id.split(':')[1]!.split('/')[0] as EvidenceConcept['facet'], label: { en }, aliases, broader, status: 'active' })
  const problems = checkConcepts([c('c:outcome/x', 'X'), c('c:intervention/y', 'Y', ['c:outcome/x']), c('c:population/anxiety', 'Anxiety'), c('c:outcome/anxiety', 'Anxiety')])
  assert.ok(problems.some((p) => p.where === 'c:intervention/y' && p.what.includes('another facet')))
  assert.ok(problems.some((p) => p.what.includes('already used by another concept')))
})

// @spec SMT-EXPORT-004
test('导出的作品分片被同长度改了一个字节 ⇒ 结构闸只报这一片的校验码对不上；还原后又通过', async () => {
  const root = makeTempRepo()
  const second = { ...card, id: 'openalex:W2', doi: '10.1000/second', pmid: null, title: 'Second', topics: [], keywords: ['Sleep'] }
  await runSample({ root, openalex: fakeOpenAlex('found', [card, second]), now: () => new Date('2026-10-31T00:00:00Z'), log: () => {} })
  const { outDir } = runExport({ root, now: new Date('2026-11-01T00:00:00Z'), sourceCommit: null, repository: '', maintainers: [] })
  assert.deepEqual(checkExport(outDir, root), [])
  const shards = listFiles(join(outDir, 'works'))
  assert.ok(shards.length > 0) // 夹具里确实有作品分片，下面的循环不是空跑
  for (const file of shards) {
    const original = readFileSync(file)
    // 把标题的第一个字母换掉：字节数不变，仍是合法的 JSON，只有内容变了
    const text = original.toString('utf8')
    const hit = /"title":"([A-Za-z])/.exec(text)
    assert.ok(hit, `no title to change in ${file}`)
    const at = hit.index + hit[0].length - 1
    const changed = Buffer.from(text.slice(0, at) + (text[at] === 'Q' ? 'Z' : 'Q') + text.slice(at + 1), 'utf8')
    assert.equal(changed.length, original.length)
    writeFileSync(file, changed)
    assert.deepEqual(checkExport(outDir, root).map((p) => [p.where, p.what]), [[relative(outDir, file).split('\\').join('/'), 'sha256 does not match manifest']])
    writeFileSync(file, original)
    assert.deepEqual(checkExport(outDir, root), [])
  }
})

// @spec SMT-LEDGER-008
test('作品键：前缀对、值不成形的行被指出（账本、标准答案、模型参考标注、名片）；引擎归一后的写法通过', () => {
  const person = { kind: 'person', id: 'gh:12', tier: 'contributor' } as const
  const base = { id: 'a_0123456789abcdef0123', at: '', kind: 'tag', op: 'add', subject: 'tag:x', payload: { kind: 'tag', tag: 'x' }, note: null, source: {}, supersedes: null, by: person } as const
  const good = ['doi:10.1177/10870547251344731', 'doi:10.1000/a.1', 'openalex:W4411385005', 'pmid:40524599']
  const bad = ['pmid:abc', 'pmid:40524599x', 'pmid:007', 'doi:not-a-doi', 'doi:10.1177/ABC', 'DOI:10.1177/abc', 'openalex:12345', 'openalex:w123', 'isbn:999', 'onsite:42', '10.1177/abc', '']
  for (const key of good) {
    assert.deepEqual(checkAnnotation({ ...base, work_id: key }, 'f:1'), [], key)
    assert.deepEqual(checkGoldRow({ work_id: key, tags: [], by: 'gh:1', at: '2026-11-01T00:00:00Z' }, 'g:1'), [], key)
    assert.deepEqual(checkReferenceRow({ work_id: key, tags: [], by: 'model:reader', at: '2026-11-01T00:00:00Z' }, 'r:1'), [], key)
  }
  for (const key of bad) {
    assert.deepEqual(checkAnnotation({ ...base, work_id: key }, 'f:1').map((p) => p.what), [`bad work_id ${key}`], key)
    assert.equal(checkGoldRow({ work_id: key, tags: [], by: 'gh:1', at: '2026-11-01T00:00:00Z' }, 'g:1').length, 1, key)
    assert.equal(checkReferenceRow({ work_id: key, tags: [], by: 'model:reader', at: '2026-11-01T00:00:00Z' }, 'r:1').length, 1, key)
  }
  // 名片行：以前只看 work_id 是不是字符串，现在与断言同一条规则
  const root = makeTempRepo()
  const snap = (work_id: string) => JSON.stringify({ work_id, aliases: [], card: null, snapshot_at: '', snapshot_source: 'openalex' })
  writeFileSync(join(root, 'data', 'works', '00.jsonl'), `${snap('doi:10.1000/a.1')}\n${snap('isbn:999')}\n${snap('pmid:abc')}\n`)
  assert.deepEqual(checkRepo(root).map((p) => [p.where, p.what]), [['data/works/00.jsonl:2', 'bad work_id isbn:999'], ['data/works/00.jsonl:3', 'bad work_id pmid:abc']])
})

// @spec SMT-LEDGER-009
test('账本里同一个断言编号出现两次、登录名快照里的账号不是 gh:<数字>：结构闸指出', () => {
  const root = makeTempRepo()
  mkdirSync(join(root, 'data', 'assertions', '2026'), { recursive: true })
  const row = (id: string) => JSON.stringify({ id, at: '2026-11-01T00:00:00Z', work_id: 'doi:10.1000/a.1', kind: 'tag', op: 'add', subject: 'tag:x', by: { kind: 'person', id: 'gh:1', tier: 'contributor' }, payload: { kind: 'tag', tag: 'x' }, note: null, source: {}, supersedes: null })
  const a = row('a_0123456789abcdef0123')
  const b = row('a_0123456789abcdef0124')
  writeFileSync(join(root, 'data', 'assertions', '2026', '11.jsonl'), `${a}\n${b}\n`)
  writeFileSync(join(root, 'data', 'actors.jsonl'), `${JSON.stringify({ id: 'gh:1', login: 'someone', seen_at: '2026-11-01T00:00:00Z' })}\n`)
  assert.deepEqual(checkRepo(root), [])
  // 同一行原样再追加一次（同一个文件里、另一个月的文件里都算）
  writeFileSync(join(root, 'data', 'assertions', '2026', '11.jsonl'), `${a}\n${b}\n${b}\n`)
  writeFileSync(join(root, 'data', 'assertions', '2026', '12.jsonl'), `${a}\n`)
  assert.deepEqual(checkRepo(root).map((p) => [p.where, p.what]), [
    ['data/assertions/2026/11.jsonl:3', 'duplicate assertion id a_0123456789abcdef0124 (first seen at data/assertions/2026/11.jsonl:2)'],
    ['data/assertions/2026/12.jsonl:1', 'duplicate assertion id a_0123456789abcdef0123 (first seen at data/assertions/2026/11.jsonl:1)'],
  ])
  writeFileSync(join(root, 'data', 'assertions', '2026', '11.jsonl'), `${a}\n${b}\n`)
  writeFileSync(join(root, 'data', 'assertions', '2026', '12.jsonl'), '')
  // 登录名快照：账号只能是 gh:<数字>，登录名要是字符串
  writeFileSync(join(root, 'data', 'actors.jsonl'), [{ id: 'gh:1', login: 'someone', seen_at: '' }, { id: 'octocat', login: 'octocat', seen_at: '' }, { id: 'gh:2', seen_at: '' }, { id: 'redacted:0123456789ab', login: 'x', seen_at: '' }].map((x) => JSON.stringify(x)).join('\n') + '\n')
  assert.deepEqual(checkRepo(root).map((p) => [p.where, p.what]), [
    ['data/actors.jsonl:2', 'actor id must look like gh:<digits>: octocat'],
    ['data/actors.jsonl:3', 'actor row needs a login'],
    ['data/actors.jsonl:4', 'actor id must look like gh:<digits>: redacted:0123456789ab'],
  ])
})
