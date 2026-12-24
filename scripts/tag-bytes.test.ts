/**
 * 特征测试（只钉现状，不带规格标记）：打标签器的版本号、包文件的字节、包文件名，对固定输入的结果。
 * 版本号一变，旧包就不再参与重算、账本里会整组重写——所以「同样的词表与参数算出同样的版本号」是不能悄悄变的。
 * 快照在 `tag-bytes.snap.json`；有意改了就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件，并在提交里说明。
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FROZEN_CONFIG, FROZEN_TAGS, FROZEN_WORKS, buildFrozenLedger, card, matchSnapshot } from './lib/test-fixtures.js'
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
