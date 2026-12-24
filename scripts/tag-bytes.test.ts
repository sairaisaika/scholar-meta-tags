/**
 * 特征测试（只钉现状，不带规格标记）：打标签器的版本号、包文件的字节、包文件名，对固定输入的结果。
 * 版本号一变，旧包就不再参与重算、账本里会整组重写——所以「同样的词表与参数算出同样的版本号」是不能悄悄变的。
 * 快照在 `tag-bytes.snap.json`；有意改了就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件，并在提交里说明。
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_STUDY_DESIGNS } from 'scholar-meta'
import { FROZEN_CONFIG, FROZEN_TAGS, FROZEN_WORKS, buildFrozenLedger, card, makeFrozenRepo, matchSnapshot } from './lib/test-fixtures.js'
import { appendWork, loadConfig, loadVocab, paths, writeJson } from './lib/store.js'
import { TAGGER_ID, TAGGER_RULES, enginePin, expectedPackages, isOwnPackage, packageName, serializePackage, taggerInputOf, taggerVersion, vocabularyEntries } from './lib/tagger.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'tag-bytes.snap.json')
const ENGINE = 'https://example.org/scholar-meta-9.9.9.tgz'

test('版本号：固定的词条、引擎、门槛、上限 ⇒ 固定的版本号；四样里任何一样变了都变；revision 为 0 等于没写', () => {
  const entries = vocabularyEntries(FROZEN_TAGS)
  const base = { minConfidence: 0.5, maxTags: 20, engine: ENGINE }
  const v = taggerVersion(entries, base)
  matchSnapshot(SNAP, 'entries', entries)
  matchSnapshot(SNAP, 'versions', {
    base: v,
    revision_1: taggerVersion(entries, { ...base, revision: 1 }),
    other_engine: taggerVersion(entries, { ...base, engine: `${ENGINE}?` }),
    other_min: taggerVersion(entries, { ...base, minConfidence: 0.6 }),
    other_max: taggerVersion(entries, { ...base, maxTags: 19 }),
    fewer_entries: taggerVersion(entries.slice(1), base),
    no_entries: taggerVersion([], base),
  })
  assert.equal(taggerVersion(entries, { ...base, revision: 0 }), v)
  assert.match(v, new RegExp(`^r${TAGGER_RULES}-[0-9a-f]{12}$`))
  // 不给引擎就取本仓 package.json 里钉的那一行
  assert.equal(taggerVersion(entries, { minConfidence: 0.5, maxTags: 20 }), taggerVersion(entries, { minConfidence: 0.5, maxTags: 20, engine: enginePin() }))
  assert.equal(TAGGER_ID, 'smt-vocabulary')
})

test('包文件名与包文件的字节：对固定的包逐字相同', () => {
  matchSnapshot(SNAP, 'package_names', [packageName('r1-0123456789ab', 1), packageName('r1-0123456789ab', 12), packageName('r1-0123456789ab', 1000)])
  assert.deepEqual(['smt-vocabulary-r1-0123456789ab-001.json', 'smt-vocabulary-r1-0123456789ab-1000.json', 'smt-vocabulary-r1-0123456789AB-001.json', 'other-r1-0123456789ab-001.json', 'smt-vocabulary-r1-0123456789ab-001.JSON'].map(isOwnPackage), [true, false, false, false, false])
  const tagger = { id: TAGGER_ID, version: 'r1-0123456789ab' }
  matchSnapshot(SNAP, 'package_bytes', {
    two_items: serializePackage({ contract: '0.0.0', tagger, untagged: ['pmid:9'], items: [
      { work_id: 'doi:10.1/a', tags: [{ tag: 'ADHD', confidence: 0.9 }, { tag: 'Sleep', confidence: null }] },
      { work_id: 'doi:10.1/b', tags: [{ tag: '睡眠 "引号" \\', confidence: 0.5 }] },
    ] } as never),
    no_items: serializePackage({ contract: '0.0.0', tagger, untagged: [], items: [] } as never),
  })
})

test('名片 → 打标签器的输入：只读标题、关键词与 MeSH、主主题、语言；没有名片或没有标题 ⇒ null', () => {
  const snap = { work_id: 'doi:10.1/a', aliases: [], card: { ...card, abstract: null, keywords: ['Keyword one', 'Keyword two'], mesh: ['Mesh one'], topics: [{ id: 'openalex:T1', display_name: 'Primary topic' }, { id: 'openalex:T2', display_name: 'Secondary topic' }] }, snapshot_at: '2026-03-01T00:00:00Z', snapshot_source: 'openalex' as const }
  matchSnapshot(SNAP, 'tagger_input', taggerInputOf(snap))
  assert.equal(taggerInputOf({ ...snap, card: null }), null)
  assert.equal(taggerInputOf({ ...snap, card: { ...snap.card, title: '  ' } }), null)
  assert.deepEqual(taggerInputOf({ ...snap, card: { ...snap.card, topics: [] } })?.topics, [])
})

test('冻结夹具仓该有的包：文件名、分包、每个文件的字节（版本号换成占位，因为它含本仓钉的引擎）', async () => {
  const root = await buildFrozenLedger()
  const { run, files } = await expectedPackages(root)
  const version = taggerVersion(vocabularyEntries(FROZEN_TAGS), { minConfidence: FROZEN_CONFIG.model_min_confidence, maxTags: FROZEN_CONFIG.import.max_tags_per_work })
  assert.equal(run.tagger.version, version)
  const mask = (s: string) => s.split(version).join('<version>')
  // 每包最多 3 篇：打出标签的有 6 篇，所以分两个文件；没打出标签的记在第一个文件里
  assert.deepEqual([...files.keys()], [packageName(version, 1), packageName(version, 2)])
  matchSnapshot(SNAP, 'frozen_packages', { works: run.works, suggestions: run.suggestions, untagged: run.untagged, files: Object.fromEntries([...files].map(([name, text]) => [mask(name), mask(text)])) })
  // 只打一部分作品：包里只有那几篇
  const only = await expectedPackages(root, new Set([FROZEN_WORKS.WA, FROZEN_WORKS.WC]))
  matchSnapshot(SNAP, 'frozen_packages_only', Object.fromEntries([...only.files].map(([name, text]) => [mask(name), mask(text)])))
})

// ── 下面几条不用快照，直接写死期望：分包、`untagged` 放哪、什么时候出包、文件名认哪种、两个缺省值 ──────────────────────────
/** 一个只有名片的小仓：`tagged` 篇打得出标签（标题里有词表里的词），`blank` 篇打不出；`importConfig` 给 null 就把配置里的 import 一节删掉 */
function cardRepo(tagged: number, blank: number, importConfig: { max_items_per_package?: number; max_tags_per_work?: number } | null): string {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  const { import: _unused, ...rest } = FROZEN_CONFIG
  writeJson(paths(root).config, importConfig ? { ...rest, import: importConfig } : rest)
  const put = (work_id: string, title: string) => appendWork({
    work_id, aliases: [], card: { ...card, id: null, doi: work_id.slice(4), pmid: null, abstract: null, title, keywords: [], mesh: [], topics: [] },
    snapshot_at: '2026-03-01T00:00:00.000Z', snapshot_source: 'openalex',
  }, root)
  for (let i = 0; i < tagged; i++) put(`doi:10.1000/t.${String(i).padStart(5, '0')}`, `Methylphenidate trial ${i}`)
  for (let i = 0; i < blank; i++) put(`doi:10.1000/u.${String(i).padStart(5, '0')}`, `Nothing to match ${i}`)
  return root
}
const parsed = (files: ReadonlyMap<string, string>) => [...files.values()].map((text) => JSON.parse(text) as { untagged: string[]; items: Array<{ work_id: string }> })

test('分包时 untagged 只记在第一个文件里，后面的文件是空数组；条目按作品键排序后依次切', async () => {
  const root = cardRepo(5, 2, { max_items_per_package: 2, max_tags_per_work: 4 })
  const { run, files } = await expectedPackages(root)
  assert.deepEqual([run.works, run.items.length, run.untagged], [7, 5, ['doi:10.1000/u.00000', 'doi:10.1000/u.00001']])
  assert.deepEqual([...files.keys()], [1, 2, 3].map((part) => packageName(run.tagger.version, part)))
  const pkgs = parsed(files)
  assert.deepEqual(pkgs.map((p) => p.untagged), [['doi:10.1000/u.00000', 'doi:10.1000/u.00001'], [], []])
  assert.deepEqual(pkgs.map((p) => p.items.map((i) => i.work_id)), [
    ['doi:10.1000/t.00000', 'doi:10.1000/t.00001'], ['doi:10.1000/t.00002', 'doi:10.1000/t.00003'], ['doi:10.1000/t.00004'],
  ])
})

test('只有打不出标签的作品 ⇒ 仍出一个包（条目为空、untagged 记全）；一篇有名片的都没有 ⇒ 不出包', async () => {
  const only = await expectedPackages(cardRepo(0, 2, { max_items_per_package: 2, max_tags_per_work: 4 }))
  assert.deepEqual([only.run.works, only.run.items.length], [2, 0])
  assert.deepEqual([...only.files.keys()], [packageName(only.run.tagger.version, 1)])
  assert.deepEqual(parsed(only.files).map((p) => [p.untagged, p.items]), [[['doi:10.1000/u.00000', 'doi:10.1000/u.00001'], []]])
  const none = await expectedPackages(cardRepo(0, 0, { max_items_per_package: 2, max_tags_per_work: 4 }))
  assert.deepEqual([none.run.works, none.files.size], [0, 0])
})

test('包文件名：序号必须正好三位（一位、两位、四位都不认）；版本前缀与哈希的形状不对也不认', () => {
  const own = (name: string) => isOwnPackage(name)
  assert.deepEqual(['smt-vocabulary-r1-0123456789ab-001.json', 'smt-vocabulary-r12-0123456789ab-999.json'].map(own), [true, true])
  assert.deepEqual([
    'smt-vocabulary-r1-0123456789ab-1.json', 'smt-vocabulary-r1-0123456789ab-01.json', 'smt-vocabulary-r1-0123456789ab-99.json', 'smt-vocabulary-r1-0123456789ab-0001.json',
    'smt-vocabulary-r1-0123456789a-001.json', 'smt-vocabulary-r1-0123456789abc-001.json', 'smt-vocabulary-r-0123456789ab-001.json', 'smt-vocabulary-1-0123456789ab-001.json',
    'smt-vocabulary-r1-0123456789ab-001.json.bak', 'x-smt-vocabulary-r1-0123456789ab-001.json', 'smt-vocabularyr1-0123456789ab-001.json',
  ].map(own), new Array(11).fill(false))
})

test('配置里没有 import 一节 ⇒ 每篇标签上限按 20 算进版本号，一个文件最多 5000 篇', async () => {
  const root = cardRepo(5001, 1, null)
  assert.equal(loadConfig(root).import, undefined)
  const { run, files } = await expectedPackages(root)
  const entries = vocabularyEntries(loadVocab(root).tags)
  assert.equal(run.tagger.version, taggerVersion(entries, { minConfidence: FROZEN_CONFIG.model_min_confidence, maxTags: 20 }))
  assert.notEqual(run.tagger.version, taggerVersion(entries, { minConfidence: FROZEN_CONFIG.model_min_confidence, maxTags: 19 }))
  assert.deepEqual([...files.keys()], [packageName(run.tagger.version, 1), packageName(run.tagger.version, 2)])
  const pkgs = parsed(files)
  assert.deepEqual(pkgs.map((p) => [p.items.length, p.untagged.length]), [[5000, 1], [1, 0]])
  assert.deepEqual([pkgs[0]!.items[4999]!.work_id, pkgs[1]!.items[0]!.work_id], ['doi:10.1000/t.04999', 'doi:10.1000/t.05000'])
})
