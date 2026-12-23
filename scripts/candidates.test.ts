/**
 * 候选数字（data/model-candidates/ → 导出 candidates.json）：形状与范围的检查、坏条目报出来、导出确定且能被结构闸对上。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { EvidenceConcept } from 'scholar-meta'
import { buildCandidates, candidatesHash, estimateIssues, loadCandidates, serializeCandidates } from './lib/candidates.js'
import { parseCandidates } from '../site/src/candidates.js'

const ok = { outcome: 'ADHD symptoms', comparison: 'vs Placebo', timepoint: '8 weeks', metric: 'md', value: -3.2, ci_low: -5.1, ci_high: -1.3, n: 120, p_value: 0.001, higher_is_better: false, direction: 'favours' }
const CONCEPTS: EvidenceConcept[] = [{ id: 'c:outcome/adhd-symptoms', facet: 'outcome', label: { en: 'ADHD symptoms', zh: 'ADHD 症状' }, aliases: [], broader: [], status: 'active' } as EvidenceConcept]
const SHA = 'a'.repeat(64)

// @spec SMT-ABSTRACT-005
test('候选：合法的一条没有问题；区间不包住点估计、比值为负、样本量不是正整数、p 越界、未知字段、度量是 other，都报', () => {
  assert.deepEqual(estimateIssues(ok), [])
  assert.deepEqual(estimateIssues({ ...ok, value: 0 }), ['ci_order'])
  assert.deepEqual(estimateIssues({ ...ok, metric: 'or', value: -1, ci_low: -2, ci_high: 0.5 }), ['ratio_not_positive'])
  assert.deepEqual(estimateIssues({ ...ok, n: 12.5 }), ['n'])
  assert.deepEqual(estimateIssues({ ...ok, p_value: 1.5 }), ['p_value'])
  assert.deepEqual(estimateIssues({ ...ok, ci_high: null }), ['ci_half'])
  assert.deepEqual(estimateIssues({ ...ok, quote: 'x' }), ['unknown_field:quote'])
  assert.deepEqual(estimateIssues({ ...ok, metric: 'other' }), ['metric'])
  assert.deepEqual(estimateIssues({ ...ok, direction: 'up' }), ['direction'])
})

// @spec SMT-ABSTRACT-006
test('候选文件：坏条目报出来、合法的照收；导出确定（与文件顺序无关）、结局解析到概念、哈希稳定', () => {
  const root = mkdtempSync(join(tmpdir(), 'smt-cand-'))
  try {
    mkdirSync(join(root, 'data', 'model-candidates'), { recursive: true })
    const file = (items: unknown[]) => JSON.stringify({ format: 1, model: { id: 'smt-abstract-effects', version: 'v1' }, items })
    writeFileSync(join(root, 'data', 'model-candidates', 'a.json'), file([
      { work_id: 'doi:a', abstract_sha256: SHA, estimates: [ok, { ...ok, value: 9 }] },
      { work_id: 'doi:missing', abstract_sha256: SHA, estimates: [ok] },
      { work_id: 'doi:a', abstract_sha256: SHA, estimates: [ok] },
    ]))
    const r = loadCandidates(root, new Set(['doi:a']))
    assert.deepEqual(r.problems.map((p) => [p.where, p.code]), [['items[0].estimates[1]', 'ci_order'], ['items[1]', 'unknown_work'], ['items[2]', 'duplicate_work']])
    const out = buildCandidates(r.files, CONCEPTS)
    assert.deepEqual([out.counts, out.works['doi:a']!.map((x) => [x.outcome_id, x.model, x.value])], [{ works: 1, estimates: 1 }, [['c:outcome/adhd-symptoms', 'smt-abstract-effects', -3.2]]])
    assert.equal(candidatesHash(buildCandidates([...r.files].reverse(), CONCEPTS)), candidatesHash(out))
    // 页面读回：形状同导出
    const back = parseCandidates(JSON.parse(serializeCandidates(out)))
    assert.equal(back.get('doi:a')![0]!.value, -3.2)
    // 页面也不信形状不对的条目
    assert.equal(parseCandidates({ format: 1, works: { 'doi:x': [{ ...ok, model: 'm', value: 0 }] } }).size, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// @spec SMT-ABSTRACT-006
test('候选文件：两个模型各一个文件，正着读、反着读，导出的内容与哈希相同', () => {
  const root = mkdtempSync(join(tmpdir(), 'smt-cand-order-'))
  try {
    mkdirSync(join(root, 'data', 'model-candidates'), { recursive: true })
    const file = (id: string, version: string, items: unknown[]) => JSON.stringify({ format: 1, model: { id, version }, items })
    // 文件名的先后与模型名的先后故意相反
    writeFileSync(join(root, 'data', 'model-candidates', 'a.json'), file('model-b', 'v1', [{ work_id: 'doi:a', abstract_sha256: SHA, estimates: [ok] }, { work_id: 'doi:b', abstract_sha256: SHA, estimates: [{ ...ok, value: -2 }] }]))
    writeFileSync(join(root, 'data', 'model-candidates', 'b.json'), file('model-a', 'v2', [{ work_id: 'doi:a', abstract_sha256: SHA, estimates: [{ ...ok, value: -3 }] }]))
    const r = loadCandidates(root, new Set(['doi:a', 'doi:b']))
    assert.deepEqual(r.problems, [])
    assert.deepEqual(r.files.map((x) => x.model.id), ['model-b', 'model-a'])
    const forward = buildCandidates(r.files, CONCEPTS)
    const backward = buildCandidates([...r.files].reverse(), CONCEPTS)
    assert.deepEqual(forward.counts, { works: 2, estimates: 3 })
    assert.deepEqual(forward.models.map((m) => m.id), ['model-a', 'model-b'])
    assert.equal(serializeCandidates(backward), serializeCandidates(forward))
    assert.equal(candidatesHash(backward), candidatesHash(forward))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
