/**
 * 汇总链端到端：issue 正文（抄数字、定设计、认可 / 盲抄、编辑审核、判独立性）→ intake 解析校验 → 账本 →
 * 导出 → 引擎读回 → 引擎的合成表函数。问的只有一件事：这一格能不能汇总。
 * 全部不出网；夹具只用临时仓根，不依赖 `local/`。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildSynthesisTable, createCommunityPorts, readCommunityExport } from 'scholar-meta'
import type { EvidenceAnnotation, EvidenceCommunityWork, SynthesisTable } from 'scholar-meta'
import { FORM_ID, parseIssueBody, validateSubmission } from './lib/intake-core.js'
import type { Actor } from './lib/intake-core.js'
import { appendJsonl, appendWork, loadConfig, loadVocab, monthFile, readJsonl } from './lib/store.js'
import { card, makeTempRepo, reExtractItem, renderIssueBody, rowItem } from './lib/test-fixtures.js'
import { runExport } from './lib/export-run.js'
import { checkExport } from './lib/check-export.js'

const now = new Date('2026-10-31T09:00:00Z')
const STUDIES = [1, 2, 3, 4, 5]
const workOf = (i: number): string => `doi:10.1000/pool${i}`
/** 第 i 篇抄到的效应量：五篇各不相同，方向一致 */
const valueOf = (i: number): number => -0.3 - i * 0.05

const actor = (id: number, tier: Actor['tier'] = 'contributor'): Actor => ({ id: `gh:${id}`, login: `u${id}`, tier, type: 'User', created_at: '2020-01-01T00:00:00Z' })
const designItem = { kind: 'facet', op: 'add', subject: 'facet:design', payload: { kind: 'facet', facet: 'design', value: 'rct', locator: 'Abstract-Methods' } }
const endorseItem = (subject: string) => ({ kind: 'review', op: 'endorse', subject, payload: { kind: 'review', reason: null } })
const independenceItem = (work: string) => ({ kind: 'independence', op: 'set', subject: 'row:o1', payload: { kind: 'independence', study_id: work, dependence_id: work, independence_verified: true, note: null } })

interface ChainOptions {
  /** 入库哪几篇（默认五篇全入） */
  studies?: readonly number[]
  /** 这一篇只有一人抄过：没有盲抄，编辑也没审 */
  unreviewed?: number
  /** 这一篇编辑审了，但没判独立性 */
  noIndependence?: number
}

interface ChainResult {
  table: SynthesisTable
  works: EvidenceCommunityWork[]
  /** 读回后能当记录用的行数 */
  records: number
}

/** 走完整条链：每篇三条 issue（抄录者、盲抄者、编辑），入库、导出、读回、合成表 */
function runChain(options: ChainOptions = {}): ChainResult {
  const root = makeTempRepo()
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  const all: EvidenceAnnotation[] = []
  let tick = 0
  let issue = 0
  /** 一条 issue：渲染正文 → 解析 → 校验 → 写入月片；这条链上不许有被拒、被搁置的 */
  const ingest = (by: Actor, items: unknown[], work: string): void => {
    const parsed = parseIssueBody(renderIssueBody({ form: FORM_ID, work_id: work, items }, work))
    assert.ok(parsed.ok)
    const at = new Date(now.getTime() + ++tick * 60_000)
    const r = validateSubmission(parsed.raw, by, { config, facets: vocab.facets, existing: all, now: at, source: { issue: ++issue, form: FORM_ID } })
    assert.equal(r.held, false)
    assert.deepEqual(r.rejected, [])
    assert.equal(r.accepted.length, items.length)
    appendJsonl(join(root, 'data', 'assertions', monthFile(at).rel), r.accepted)
    all.push(...r.accepted)
  }
  const editor = actor(9, 'editor')
  for (const i of options.studies ?? STUDIES) {
    const work = workOf(i)
    appendWork({ work_id: work, aliases: [], card: { ...card, id: `openalex:W90000${i}`, doi: `10.1000/pool${i}`, pmid: null, abstract: null }, snapshot_at: now.toISOString(), snapshot_source: 'openalex' }, root)
    // 抄录者：定设计（带出处）、抄一行数字
    ingest(actor(1), [designItem, rowItem('o1', valueOf(i))], work)
    if (i === options.unreviewed) continue
    // 另一人：认可设计、盲抄同一行，数字一致
    ingest(actor(2), [endorseItem('facet:design'), reExtractItem('o1', valueOf(i))], work)
    // 编辑：审核这一行，并判定这篇研究独立
    ingest(editor, i === options.noIndependence ? [endorseItem('row:o1')] : [endorseItem('row:o1'), independenceItem(work)], work)
  }

  const { outDir, issues } = runExport({ root, out: 'export/v1', now, sourceCommit: 'test', repository: 'https://example.org/r', maintainers: ['someone'] })
  assert.deepEqual(issues, [])
  assert.deepEqual(checkExport(outDir), [])
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'))
  const shards = (manifest.shards as Array<{ path: string }>).map((s) => readJsonl<EvidenceCommunityWork>(join(outDir, s.path)).rows.map((r) => r.value))
  const read = readCommunityExport(manifest, shards, { concepts: JSON.parse(readFileSync(join(outDir, 'concepts.json'), 'utf8')) })
  assert.deepEqual(read.issues, [])
  assert.ok(read.ok)
  const { records, contexts, issues: recordIssues } = createCommunityPorts(read.value).records()
  assert.deepEqual(recordIssues, [])
  return { table: buildSynthesisTable(records, contexts), works: read.value.works, records: records.length }
}

// @spec SMT-EXPORT-007
test('汇总链：五行同格、编辑审核并判过独立性 ⇒ 合成表这一格可以汇总', () => {
  const { table, works, records } = runChain()
  // 每一行都走到了「编辑审核过」，没有抄录冲突
  assert.equal(works.length, 5)
  for (const w of works) {
    assert.equal(w.rows.length, 1)
    assert.equal(w.rows[0]!.decision.state, 'confirmed')
    assert.equal(w.rows[0]!.decision.verification, 'editor')
    assert.deepEqual(w.rows[0]!.decision.issues, [])
  }
  assert.equal(records, 5)
  assert.deepEqual(table.counts, { reports: 5, studies: 5, observations: 5, unidentified: 0 })
  // 五行落在同一格
  assert.equal(table.facets.length, 1)
  const cell = table.facets[0]!
  assert.equal(cell.record_ids.length, 5)
  assert.deepEqual(cell.blockers, [])
  // 这一格可以汇总，合并估计由五项研究算出，落在五个数字之间
  assert.ok(cell.pooling)
  assert.equal(cell.pooling.allowed, true)
  assert.equal(cell.pooling.reason, 'ok')
  assert.equal(cell.pooling.studies, 5)
  const estimate = cell.pooling.estimate
  assert.ok(estimate)
  assert.equal(estimate.k, 5)
  assert.equal(estimate.metric, 'smd')
  assert.ok(Math.abs(estimate.estimate - -0.45) < 1e-9, `合并估计 ${estimate.estimate}`)
  assert.ok(estimate.ci_low < estimate.estimate && estimate.estimate < estimate.ci_high)
  assert.ok(estimate.ci_high < 0)
})

// @spec SMT-EXPORT-008
test('汇总链反例：少一行、有一行没审核、有一篇没判独立性 ⇒ 这一格不可以汇总', () => {
  /** 五行所在的那一格（反例里没审核的那一行会掉到别的格，不算它） */
  const cellOf = (table: SynthesisTable) => {
    const cells = table.facets.filter((f) => f.record_ids.some((id) => id.endsWith('/o1')))
    assert.equal(cells.length, 1)
    return cells[0]!
  }

  // 少一行：只有四篇入库，四行都审过、判过独立
  const four = runChain({ studies: [1, 2, 3, 4] })
  assert.deepEqual(four.works.map((w) => w.rows[0]!.decision.verification), ['editor', 'editor', 'editor', 'editor'])
  assert.equal(four.table.counts.studies, 4)
  assert.equal(cellOf(four.table).record_ids.length, 4)
  assert.deepEqual(cellOf(four.table).blockers, ['too_few_studies'])
  assert.equal(cellOf(four.table).pooling, null)

  // 有一行没审核：第三篇只有一人抄过，这一行待定，不进这一格
  const unreviewed = runChain({ unreviewed: 3 })
  const pendingWork = unreviewed.works.find((w) => w.work_id === workOf(3))
  assert.ok(pendingWork)
  assert.equal(pendingWork.rows[0]!.decision.state, 'pending')
  assert.equal(pendingWork.rows[0]!.decision.verification, 'single')
  assert.equal(cellOf(unreviewed.table).record_ids.length, 4)
  assert.ok(!cellOf(unreviewed.table).record_ids.some((id) => id.includes(workOf(3))))
  assert.deepEqual(cellOf(unreviewed.table).blockers, ['too_few_studies'])
  assert.equal(cellOf(unreviewed.table).pooling, null)

  // 有一篇没判独立性：五行都审过、都在这一格，但第三篇的独立性没人判
  const unverified = runChain({ noIndependence: 3 })
  assert.deepEqual(unverified.works.map((w) => w.rows[0]!.decision.verification), ['editor', 'editor', 'editor', 'editor', 'editor'])
  assert.equal(cellOf(unverified.table).record_ids.length, 5)
  assert.deepEqual(cellOf(unverified.table).blockers, ['dependence_unverified'])
  assert.equal(cellOf(unverified.table).pooling, null)

  // 三个反例里都没有任何一格给出合并估计
  for (const r of [four, unreviewed, unverified]) assert.ok(r.table.facets.every((f) => f.pooling === null))
})

// @spec SMT-EXPORT-008
test('汇总链反例：没审核的行不计入——五篇审过、第六篇只有一人抄 ⇒ 这一格按五项研究汇总，不含第六篇', () => {
  // 上一条里「有一行没审核」与「少一行」落在同一个阻碍上，分不出「没审核的行被放进格里、另有原因拦住」。
  // 这里让其余五行够数：没审核的那一行要是被算进去，研究数会是 6、合并估计也会偏
  const six = runChain({ studies: [1, 2, 3, 4, 5, 6], unreviewed: 6 })
  assert.equal(six.works.length, 6)
  // 第六篇那一行的数字不当记录用：这一篇只剩一条不带数字的作品级记录，落在自己的格里，那一格不给合并估计
  assert.equal(six.records, 6)
  assert.equal(six.table.counts.studies, 5)
  assert.ok(six.table.facets.every((f) => !f.record_ids.some((id) => id.includes(`${workOf(6)}/`))))
  for (const f of six.table.facets.filter((x) => x.record_ids.some((id) => id.includes(workOf(6))))) {
    assert.deepEqual(f.record_ids.filter((id) => !id.includes(workOf(6))), [])
    assert.equal(f.pooling, null)
  }
  const cells = six.table.facets.filter((f) => f.record_ids.some((id) => id.endsWith('/o1')))
  assert.equal(cells.length, 1)
  const cell = cells[0]!
  assert.equal(cell.record_ids.length, 5)
  assert.deepEqual(cell.blockers, [])
  assert.ok(cell.pooling)
  assert.equal(cell.pooling.allowed, true)
  assert.equal(cell.pooling.studies, 5)
  assert.ok(cell.pooling.estimate)
  assert.equal(cell.pooling.estimate.k, 5)
  // 与只有这五篇时的合并估计相同（第六篇的 -0.6 没有掺进来）
  assert.ok(Math.abs(cell.pooling.estimate.estimate - -0.45) < 1e-9, `合并估计 ${cell.pooling.estimate.estimate}`)
  // 第六篇那一行确实是「只有一人抄过、待定」
  const sixth = six.works.find((w) => w.work_id === workOf(6))
  assert.ok(sixth)
  assert.equal(sixth.rows[0]!.decision.state, 'pending')
  assert.equal(sixth.rows[0]!.decision.verification, 'single')
})
