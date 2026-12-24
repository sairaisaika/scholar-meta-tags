/**
 * 裁决规则的几处边角（规则本身在引擎里，这里钉的是本仓导出时看得见的结果）：
 * 分面同票、没有任何支持者的标签、复录的容差边界、单人一份对不上的复录。全部走真的入库校验与导出，不出网。
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildTagContribution } from 'scholar-meta'
import type { EvidenceAnnotation, EvidenceCommunityDecision } from 'scholar-meta'
import { FORM_ID, validateSubmission } from './lib/intake-core.js'
import type { Actor } from './lib/intake-core.js'
import { appendJsonl, loadAssertions, loadConfig, loadVocab, monthFile } from './lib/store.js'
import { W, effect, makeTempRepo, rowContext } from './lib/test-fixtures.js'
import { runExport } from './lib/export-run.js'
import { runImport } from './import.js'
import { main as evaluateMain, qualityOf } from './evaluate.js'
import { hasSupporter, tagKeyOfRoute } from '../site/src/tag-ref.js'

const now = new Date('2026-10-31T09:00:00Z')
const actor = (id: number): Actor => ({ id: `gh:${id}`, login: `u${id}`, tier: 'contributor', type: 'User', created_at: '2020-01-01T00:00:00Z' })

/** 一个临时仓 + 「某人对某篇提交这几项」：每次提交晚一分钟，校验时看得到之前入库的全部断言 */
function repo() {
  const root = makeTempRepo()
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  let tick = 0
  const submit = (by: number, items: unknown[], work = W): EvidenceAnnotation[] => {
    const at = new Date(now.getTime() + ++tick * 60_000)
    const r = validateSubmission({ form: FORM_ID, work_id: work, items }, actor(by), { config, facets: vocab.facets, existing: loadAssertions(root).assertions, now: at, source: { issue: tick, form: FORM_ID } })
    assert.equal(r.held, false)
    assert.deepEqual(r.rejected, [])
    appendJsonl(join(root, 'data', 'assertions', monthFile(at).rel), r.accepted)
    return r.accepted
  }
  /** `later` 天之后导出（看「久未解决」队列时用） */
  const exported = (laterDays = 0) => runExport({ root, now: new Date(now.getTime() + 3_600_000 + laterDays * 86_400_000), sourceCommit: null, repository: '', maintainers: [] }).files
  return { root, submit, exported }
}

const tagAdd = (tag: string) => ({ kind: 'tag', op: 'add', payload: { kind: 'tag', tag } })
const tagRemove = (tag: string) => ({ kind: 'tag', op: 'remove', subject: `tag:${tag.toLowerCase()}`, payload: { kind: 'tag', tag } })
const review = (op: 'endorse' | 'dispute', subject: string, reason: string | null = null) => ({ kind: 'review', op, subject, payload: { kind: 'review', reason } })
const design = (value: string) => ({ kind: 'facet', op: 'add', subject: 'facet:design', payload: { kind: 'facet', facet: 'design', value, locator: 'Methods' } })
/** 一行数字与对它的盲复录：只有点估计不同，区间、人数、p 都相同（免得别的字段也落在容差线上） */
const fixed = (value: number, around = value) => effect(value, { ci_low: around / 2, ci_high: around * 2, n: 100, p_value: 0.004 })
const row = (rowId: string, value: number, ctx: Record<string, unknown> = {}) => ({ kind: 'row', op: 'add', subject: `row:${rowId}`, payload: { kind: 'row', context: rowContext(rowId, ctx), effect: fixed(value), direction: null } })
/** `original`：被复录的那一行的点估计（区间照它的写，只让点估计不同） */
const reExtract = (rowId: string, value: number, original = value) => ({ kind: 'review', op: 'endorse', subject: `row:${rowId}`, payload: { kind: 'review', reason: null, re_extraction: { effect: fixed(value, original), direction: null }, peeked: false } })

// @spec SMT-EXPORT-011
test('研究设计同票：显示按字母顺序在前的值，与谁先提无关；1:1 待定、2:2 有争议', () => {
  const A = 'doi:10.1000/tie.a'
  const B = 'doi:10.1000/tie.b'
  const C = 'doi:10.1000/tie.c'
  const r = repo()
  r.submit(1, [design('rct')], A)
  r.submit(2, [design('cohort')], A)
  r.submit(1, [design('cohort')], B) // 顺序反过来
  r.submit(2, [design('rct')], B)
  for (const [by, v] of [[1, 'rct'], [2, 'rct'], [3, 'cohort'], [4, 'cohort']] as const) r.submit(by, [design(v)], C)
  const works = r.exported().export.works
  const of = (id: string) => works.find((w) => w.work_id === id)!.facets.design!
  for (const id of [A, B]) {
    const f = of(id)
    assert.equal(f.value, 'cohort', id)
    assert.equal(f.decision.state, 'pending', id)
    assert.deepEqual(f.decision.alternatives, [{ value: 'cohort', votes: 1 }, { value: 'rct', votes: 1 }], id)
    assert.deepEqual([f.decision.quorum?.n, f.decision.quorum?.add, f.decision.quorum?.challengers, f.decision.quorum?.challenged], [1, 1, 1, true], id)
  }
  const c = of(C)
  assert.equal(c.value, 'cohort')
  assert.equal(c.decision.state, 'disputed')
  assert.deepEqual(c.decision.alternatives, [{ value: 'cohort', votes: 2 }, { value: 'rct', votes: 2 }])
})

// @spec SMT-EXPORT-012
test('没有任何支持者的标签或结果行：不进维护者的队列、不计入待定数；裁决本身照旧留在这篇作品上', async () => {
  const MODEL_ONLY = 'doi:10.1000/zero.model'
  const r = repo()
  // ① 提出者自己撤回
  r.submit(1, [tagAdd('Alpha')])
  r.submit(1, [tagRemove('Alpha')])
  // ② 对照：有一个人支持、另一个人反对 ⇒ 照旧是「被挑战的待定」
  r.submit(1, [tagAdd('Beta')])
  r.submit(2, [review('dispute', 'tag:beta', 'the paper is not about this')])
  // ③ 只有模型建议、一个人不认可
  mkdirSync(join(r.root, 'imports'), { recursive: true })
  writeFileSync(join(r.root, 'imports', 'm.json'), JSON.stringify(buildTagContribution({ id: 'model-a', version: '1' }, [
    { work_id: MODEL_ONLY, suggestions: [{ tag_key: 'gamma', label: 'Gamma', confidence: 0.9, rationale: null }] },
  ])))
  await runImport({ root: r.root, now: () => now, log: () => {} })
  r.submit(3, [review('dispute', 'tag:gamma', 'not what this paper studies')], MODEL_ONLY)
  // ④ 提出者撤回自己抄的一行；对照：另一行只有一人抄、没撤回
  r.submit(4, [row('gone', 0.5), row('kept', 0.5, { outcome: 'another outcome' })])
  r.submit(4, [{ ...row('gone', 0.5), op: 'remove' }])

  const files = r.exported(60)
  const pendingOf = (id: string) => files.export.works.find((w) => w.work_id === id)!.pending
  // 裁决不动：两条零支持者的仍在各自作品的待定列表里，写明支持者为零
  for (const [id, subject] of [[W, 'tag:alpha'], [MODEL_ONLY, 'tag:gamma']] as const) {
    const d = pendingOf(id).find((p) => p.subject === subject)!.decision
    assert.deepEqual([d.state, d.quorum?.n, d.quorum?.add, d.quorum?.challengers], ['pending', 0, 0, 1], subject)
  }
  const gone = files.export.works.find((w) => w.work_id === W)!.rows.find((x) => x.row_id === 'gone')!.decision
  assert.deepEqual([gone.state, gone.quorum?.add, gone.quorum?.challengers], ['pending', 0, 1])
  // 队列与计数：只有 beta 与没撤回的那一行
  assert.deepEqual(files.queues.challenged, [{ work_id: W, subject: 'tag:beta', kind: 'tag', challengers: 1 }])
  assert.deepEqual(files.queues.needs_re_extraction.map((x) => x.row_id), ['kept'])
  assert.deepEqual(files.queues.stale_pending.map((s) => s.subject).sort(), ['row:kept', 'tag:beta'])
  assert.equal(files.manifest.counts.pending, 2)
  // 导出的形状没变：队列的键、清单计数的键都还是那几个
  assert.deepEqual(Object.keys(files.queues).sort(), ['challenged', 'disputed', 'needs_re_extraction', 'stale_pending', 'unlisted_values'])
  assert.deepEqual(Object.keys(files.manifest.counts).sort(), ['accepted', 'assertions', 'contributors', 'disputed', 'frames', 'pending', 'works'])
})

// @spec SMT-EXPORT-013
test('复录容差：明显在内算一致，明显超出算抄录冲突；恰好在线上的不作保证', () => {
  const r = repo()
  // 原值 0.5：相对容差 0.0025，绝对容差 0.005 ⇒ 取 0.005。原值 2：相对容差 0.01 更宽 ⇒ 取 0.01
  const cases = [
    ['in-abs', 0.5, 0.504, 'accepted'], ['out-abs', 0.5, 0.507, 'disputed'],
    ['in-rel', 2, 2.009, 'accepted'], ['out-rel', 2, 2.012, 'disputed'],
  ] as const
  cases.forEach(([id, v], i) => r.submit(1, [row(id, v, { outcome: `outcome ${i}` })]))
  cases.forEach(([id, v, again]) => r.submit(2, [reExtract(id, again, v)]))
  // 恰好在线上的两行（相对差恰为千分之五、绝对差恰为 0.005）
  r.submit(1, [row('edge-rel', 1, { outcome: 'outcome edge 1' }), row('edge-abs', 0.25, { outcome: 'outcome edge 2' })])
  r.submit(2, [reExtract('edge-rel', 1.005, 1), reExtract('edge-abs', 0.255, 0.25)])
  const rows = r.exported().export.works[0]!.rows
  const of = (id: string): EvidenceCommunityDecision => rows.find((x) => x.row_id === id)!.decision
  for (const [id, , , state] of cases) {
    assert.equal(of(id).state, state, id)
    if (state === 'accepted') assert.deepEqual([of(id).verification, of(id).issues], ['double', []], id)
    else assert.deepEqual(of(id).issues, ['extraction_conflict'], id)
  }
  // 线上的：两种结果都可能（小数在计算机里有舍入），只要求是这两种之一，并且与 issues 对得上
  for (const id of ['edge-rel', 'edge-abs']) {
    const d = of(id)
    assert.ok(d.state === 'accepted' || d.state === 'disputed', `${id}: ${d.state}`)
    assert.equal(d.issues.includes('extraction_conflict'), d.state === 'disputed', id)
  }
})

// 现行行为的记录，不是承诺（没有场景）：一份对不上的盲复录会把已经双人一致的行直接标成有争议，哪怕反对的只有这一个人。
// 这条来自引擎；要不要保留由维护者定。引擎改了这条，这个测试会红——那时按新的规则改这里与 README 的说明。
test('现行行为：单人一份对不上的盲复录，把双人一致的行标成有争议；普通的不认可只算挑战', () => {
  const r = repo()
  r.submit(1, [row('o1', 0.5), row('o2', 0.5, { outcome: 'another outcome' })])
  r.submit(2, [reExtract('o1', 0.5), reExtract('o2', 0.5)])
  r.submit(3, [reExtract('o1', 0.9, 0.5), review('dispute', 'row:o2', 'the table says something else')])
  const rows = r.exported().export.works[0]!.rows
  const o1 = rows.find((x) => x.row_id === 'o1')!.decision
  const o2 = rows.find((x) => x.row_id === 'o2')!.decision
  assert.deepEqual([o1.state, o1.issues, o1.quorum?.n, o1.quorum?.add, o1.quorum?.challengers], ['disputed', ['extraction_conflict'], 2, 2, 1])
  assert.deepEqual([o2.state, o2.issues, o2.quorum?.n, o2.quorum?.add, o2.quorum?.challengers], ['accepted', [], 2, 2, 1])
})

// @spec SMT-SITE-029
test('标签页：地址里的标签不分大小写；没有任何支持者的待定不算「带这个标签」', () => {
  assert.equal(tagKeyOfRoute('ADHD'), 'adhd')
  assert.equal(tagKeyOfRoute('  Sleep   Quality '), 'sleep quality')
  assert.equal(tagKeyOfRoute('adhd'), 'adhd')
  const pending = (add: number, challengers: number) => ({ decision: { quorum: { add, challengers } } })
  assert.equal(hasSupporter(pending(0, 1)), false)
  assert.equal(hasSupporter(pending(1, 1)), true)
  assert.equal(hasSupporter(pending(1, 0)), true)
  assert.equal(hasSupporter({ decision: { quorum: null } }), true) // 没有比例裁决信息时不猜
})

// @spec SMT-QUALITY-006
test('pnpm evaluate：「按标签平均」只平均标准答案里出现过的标签；有只被模型给出的标签时，输出里明说它们不参与', async () => {
  const printedBy = async (suggested: string[]) => {
    const root = makeTempRepo()
    mkdirSync(join(root, 'imports'), { recursive: true })
    mkdirSync(join(root, 'data', 'gold'), { recursive: true })
    writeFileSync(join(root, 'imports', 'm.json'), JSON.stringify(buildTagContribution({ id: 'model-a', version: '1' }, [
      { work_id: 'doi:10.1000/g.1', suggestions: suggested.map((tag) => ({ tag_key: tag.toLowerCase(), label: tag, confidence: 0.9, rationale: null })) },
    ])))
    await runImport({ root, now: () => now, log: () => {} })
    writeFileSync(join(root, 'data', 'gold', 'a.jsonl'), JSON.stringify({ work_id: 'doi:10.1000/g.1', tags: ['ADHD', 'Children'], by: 'gh:1', at: '2026-11-01T00:00:00Z' }) + '\n')
    const quality = qualityOf(root).models[0]!.quality
    const printed: string[] = []
    const realLog = console.log
    console.log = (...a: unknown[]) => { printed.push(a.join(' ')) }
    try { for (const lang of ['zh', 'en']) assert.equal(await evaluateMain(['--root', root, '--lang', lang]), 0) } finally { console.log = realLog }
    return { quality, report: printed.join('\n') }
  }
  // 模型给了 ADHD（命中）与 Sleep（标准答案里没有）；漏了 Children
  const mixed = await printedBy(['ADHD', 'Sleep'])
  // 标准答案里的两个标签：ADHD 的 F1 是 1，Children 是 0 ⇒ 平均 0.5。把 Sleep（F1 为 0）也算进去会是 1/3
  assert.equal(mixed.quality.macro_f1, 0.5)
  assert.deepEqual(mixed.quality.per_tag.map((x) => [x.tag_key, x.support, x.f1]), [['adhd', 1, 1], ['children', 1, 0], ['sleep', 0, 0]])
  assert.match(mixed.report, /按标签平均[^\n]*50%/)
  assert.match(mixed.report, /只算标准答案里出现过的 2 个标签；下面另有 1 个只有模型给出的标签，列出来供核对，不参与这个平均/)
  assert.match(mixed.report, /averaged over the 2 tags that appear in the reference labels only; the 1 tag\(s\) below that only the model gave are listed for checking and are not part of this average/)
  // 模型没有多给：不加这句
  const clean = await printedBy(['ADHD'])
  assert.ok(!clean.report.includes('不参与这个平均') && !clean.report.includes('not part of this average'), clean.report)
})
