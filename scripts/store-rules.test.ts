/**
 * 仓库层几条「只定义一处」的规则的特征测试：名片快照的拼法、模型 id 的形状。
 * 搬家之前这些写法散在几个命令文件里；这里把搬家前的写法逐字留一份当对照，新函数的输出必须与它逐字节相同（键的先后也算）。
 * 只钉现状，不带场景标记。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EvidenceWorkCard } from 'scholar-meta'
import { MODEL_ANNOTATOR, MODEL_ID, cardSnapshot, snapshotOf, workKeyOfCard } from './lib/store.js'
import type { WorkSnapshot } from './lib/store.js'
import { card } from './lib/test-fixtures.js'

const AT = '2026-12-24T00:00:00.000Z'

/** 搬家前入库与贡献包入库里的写法（两处逐字相同，只有时刻的来源不同） */
function oldSnapshot(workId: string, c: EvidenceWorkCard | null, at: string): WorkSnapshot {
  const aliases = c ? [c.id, c.doi ? `doi:${c.doi}` : null, c.pmid ? `pmid:${c.pmid}` : null].filter((k): k is string => !!k && k !== workId) : []
  const snapshot: WorkSnapshot = { work_id: workId, aliases: [...new Set(aliases)].sort(), card: c, snapshot_at: at, snapshot_source: 'openalex' }
  return snapshot
}

/** 搬家前冷启动书架里的写法：作品键从名片里取，摘要置空 */
function oldSnapshotOf(c: EvidenceWorkCard, at: string): WorkSnapshot | null {
  const workId = c.doi ? `doi:${c.doi}` : c.id ? c.id : null
  if (!workId) return null
  const aliases = [c.id, c.doi ? `doi:${c.doi}` : null, c.pmid ? `pmid:${c.pmid}` : null].filter((k): k is string => !!k && k !== workId)
  return { work_id: workId, aliases: [...new Set(aliases)].sort(), card: { ...c, abstract: null }, snapshot_at: at, snapshot_source: 'openalex' }
}

const CARDS: Array<[string, EvidenceWorkCard]> = [
  ['有 doi 有 pmid', card],
  ['没有 doi', { ...card, doi: null }],
  ['没有 pmid', { ...card, pmid: null }],
  ['都没有', { ...card, doi: null, pmid: null }],
  ['带摘要', { ...card, abstract: 'Background. Methods. Results.' }],
  ['没有编号', { ...card, id: '' }],
  ['什么键都没有', { ...card, id: '', doi: null, pmid: null }],
]

test('名片快照：新函数与搬家前的写法逐字节相同（有无 doi、有无 pmid、名片为空、作品键就是其中一个键）', () => {
  const keys = ['doi:10.1016/j.jad.2020.01.001', 'openalex:W3001234567', 'pmid:31900000', 'doi:10.1000/other', 'pmid:1']
  let n = 0
  for (const workId of keys) {
    for (const [name, c] of CARDS) {
      assert.equal(JSON.stringify(cardSnapshot(workId, c, AT)), JSON.stringify(oldSnapshot(workId, c, AT)), `${workId} · ${name}`)
      n++
    }
    assert.equal(JSON.stringify(cardSnapshot(workId, null, AT)), JSON.stringify(oldSnapshot(workId, null, AT)), `${workId} · 名片为空`)
    n++
  }
  assert.equal(n, 40)
  // 几个要紧的值直接写出来，免得对照与新函数一起错
  assert.equal(JSON.stringify(cardSnapshot('pmid:31900000', null, AT)), `{"work_id":"pmid:31900000","aliases":[],"card":null,"snapshot_at":"${AT}","snapshot_source":"openalex"}`)
  assert.deepEqual(cardSnapshot('pmid:31900000', card, AT).aliases, ['doi:10.1016/j.jad.2020.01.001', 'openalex:W3001234567'])
  assert.deepEqual(cardSnapshot('doi:10.1000/other', card, AT).aliases, ['doi:10.1016/j.jad.2020.01.001', 'openalex:W3001234567', 'pmid:31900000'])
  // 入库的拼法不动名片：摘要原样留着（存之前由取名片的那一层置空）
  assert.equal(cardSnapshot('pmid:1', { ...card, abstract: 'x' }, AT).card?.abstract, 'x')
})

test('冷启动书架的名片快照：作品键从名片里取、摘要置空，与搬家前的写法逐字节相同', () => {
  for (const [name, c] of CARDS) {
    const got = snapshotOf(c, AT)
    const want = oldSnapshotOf(c, AT)
    assert.equal(JSON.stringify(got), JSON.stringify(want), name)
    assert.equal(workKeyOfCard(c), want?.work_id ?? null, name)
  }
  assert.equal(snapshotOf({ ...card, id: '', doi: null }, AT), null)
  assert.equal(workKeyOfCard(card), 'doi:10.1016/j.jad.2020.01.001')
  assert.equal(workKeyOfCard({ ...card, doi: null }), 'openalex:W3001234567')
  assert.equal(snapshotOf({ ...card, abstract: 'x' }, AT)?.card?.abstract, null)
  // 与入库那一份的差别只在两处：作品键的来历、摘要置空。键相同、名片不带摘要时，两份逐字节相同
  assert.equal(JSON.stringify(snapshotOf(card, AT)), JSON.stringify(cardSnapshot('doi:10.1016/j.jad.2020.01.001', { ...card, abstract: null }, AT)))
})

test('模型 id 的形状：唯一的那份定义与搬家前两处的正则逐字相同；模型参考标注的标注者是它加前缀', () => {
  assert.equal(MODEL_ID.source, '^[a-z0-9][a-z0-9._-]{0,63}$')
  assert.equal(MODEL_ID.flags, '')
  assert.equal(MODEL_ANNOTATOR.source, '^model:[a-z0-9][a-z0-9._-]{0,63}$')
  assert.equal(MODEL_ANNOTATOR.flags, '')
  for (const [id, ok] of [['smt-vocabulary', true], ['a', true], ['0a._-', true], ['', false], ['-a', false], ['A', false], ['a b', false], [`a${'b'.repeat(63)}`, true], [`a${'b'.repeat(64)}`, false], ['a\n', false]] as Array<[string, boolean]>) {
    assert.equal(MODEL_ID.test(id), ok, JSON.stringify(id))
    assert.equal(MODEL_ANNOTATOR.test(`model:${id}`), ok, JSON.stringify(id))
  }
})
