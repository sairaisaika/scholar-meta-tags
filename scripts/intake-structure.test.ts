// 入库的结构承诺：每种断言怎么校验登记在一张按种类为键的表里；每种出口怎么收尾登记在一张表里；
// 入库端与页面共用的数只定义一处。行为本身由 intake.test.ts 与 intake-exits.test.ts 守着，这里只守「表是全的、照现状登记」。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { EVIDENCE_ANNOTATION_KINDS } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { EXIT_RULES } from './intake.js'
import { TEXT } from '../site/src/i18n.js'
import { FORM_ID, ITEM_BUILDERS, renderReceipt, validateSubmission } from './lib/intake-core.js'
import type { Actor, IntakeContext } from './lib/intake-core.js'
import { MIN_DISPUTE_REASON, REVIEW_OPS } from './lib/shared-rules.js'
import { REPO_ROOT, loadConfig, loadVocab } from './lib/store.js'
import { FIXTURE_NOW, W, makeTempRepo } from './lib/test-fixtures.js'

const root = makeTempRepo()
const config = loadConfig(root)
const vocab = loadVocab(root)
// 页面的表单层：它引的数据层要构建期注入的常量，先垫上再引入（这里只用到不看这些常量的表单检查）
Object.assign(globalThis, { __SMT_CONFIG__: config, __SMT_VOCAB__: vocab, __SMT_POLICY__: {}, __SMT_BUILD__: { at: '', engine: '' } })
const { buildItems, emptyDraft, formIssues, reviveDraft } = await import('../site/src/draft.js')
const actor = (id: number): Actor => ({ id: `gh:${id}`, login: `u${id}`, tier: 'contributor', type: 'User', created_at: '2020-01-01T00:00:00Z' })
const ctx = (existing: EvidenceAnnotation[] = []): IntakeContext => ({ config, facets: vocab.facets, existing, now: FIXTURE_NOW, source: { issue: 1, form: FORM_ID } })
const tag = { kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }

// @spec SMT-HYGIENE-021
test('断言种类的分派表：引擎的每种断言都登记了怎么校验，少登记一种类型检查不过；校验照登记的那一行走', () => {
  assert.deepEqual(Object.keys(ITEM_BUILDERS).sort(), [...EVIDENCE_ANNOTATION_KINDS].sort())
  for (const kind of EVIDENCE_ANNOTATION_KINDS) assert.equal(typeof ITEM_BUILDERS[kind], 'function', kind)
  // 少登记一种：类型检查不过。下面这一句靠 `pnpm typecheck` 守——表的类型要是放宽成「可以缺」，这条「此处应当报错」的标记自己就成了错
  const { appraisal: _dropped, ...withoutOne } = ITEM_BUILDERS
  // @ts-expect-error 少了 appraisal 这一种
  const incomplete: typeof ITEM_BUILDERS = withoutOne
  assert.equal(Object.keys(incomplete).length, EVIDENCE_ANNOTATION_KINDS.length - 1)
  // 校验真的照表走：把一种的登记换掉，提交这一种时走的就是换上去的那个；别的种类不受影响
  const real = ITEM_BUILDERS.tag
  const seen: string[] = []
  ITEM_BUILDERS.tag = (op, subjectIn, p, b) => { seen.push(`${op} ${String(p.tag)}`); return real(op, subjectIn, p, b) }
  try {
    const r = validateSubmission({ form: FORM_ID, work_id: W, items: [tag, { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'population_age', value: 'adults' } }] }, actor(1), ctx())
    assert.deepEqual([seen, r.accepted.map((a) => a.subject), r.rejected], [['add ADHD'], ['tag:adhd', 'facet:population_age'], []])
  } finally { ITEM_BUILDERS.tag = real }
  // 流程里没有再按种类名分支去校验：校验函数里不出现 `case '种类':`
  const source = readFileSync(join(REPO_ROOT, 'scripts', 'lib', 'intake-core.ts'), 'utf8')
  const byName = EVIDENCE_ANNOTATION_KINDS.filter((kind) => new RegExp(`case '${kind}'\\s*:`).test(source))
  assert.deepEqual(byName, [], `intake-core.ts 里又按种类名分支了：${byName.join('、')}`)
})

// @spec SMT-HYGIENE-023
test('入库出口的收尾表：九种出口都登记了；撤回的只有搁置与延后，停下的只有推送失败，记成处理过的只有做完与整条拒收', () => {
  const exits = Object.keys(EXIT_RULES) as Array<keyof typeof EXIT_RULES>
  assert.deepEqual(exits, ['author_not_found', 'no_payload', 'work_unresolved', 'work_rejected', 'held', 'nothing_new', 'deferred', 'retry', 'done'])
  assert.deepEqual(exits.filter((e) => EXIT_RULES[e].rollback), ['held', 'deferred'])
  assert.deepEqual(exits.filter((e) => EXIT_RULES[e].stop), ['retry'])
  assert.deepEqual(exits.filter((e) => EXIT_RULES[e].record === 'processed'), ['work_rejected', 'done'])
  // 流程里收尾只照表走：主循环里不按出口名决定撤不撤、停不停
  const source = readFileSync(join(REPO_ROOT, 'scripts', 'intake.ts'), 'utf8')
  const loop = source.slice(source.indexOf('export async function runIntake'), source.indexOf('/** 读状态'))
  assert.ok(loop.includes('EXIT_RULES[outcome.exit]') && loop.includes('rule.rollback') && loop.includes('rule.stop'), loop)
  assert.equal((source.match(/removeAll\(/g) ?? []).length, 1, '撤回只许在主循环里照表做一处')
  assert.equal((source.match(/(?<![\w$])break(?![\w$])/g) ?? []).length, 1, '停下只许在主循环里照表做一处')
})

// @spec SMT-HYGIENE-014
test('异议理由最短字数与表态清单：入库端与页面用的是共享常量文件里的同一份，边界在同一个字数上', () => {
  const proposal = validateSubmission({ form: FORM_ID, work_id: W, items: [tag] }, actor(1), ctx()).accepted
  const dispute = (reason: string) => validateSubmission({ form: FORM_ID, work_id: W, items: [{ kind: 'review', op: 'dispute', subject: 'tag:adhd', payload: { kind: 'review', reason } }] }, actor(2), ctx(proposal))
  const page = (reason: string) => {
    const d = emptyDraft()
    d.votes['tag:adhd'] = { op: 'dispute', reason }
    return formIssues(d, TEXT.zh).filter((i) => i.field === 'vote:tag:adhd').length
  }
  const short = 'x'.repeat(MIN_DISPUTE_REASON - 1), enough = 'x'.repeat(MIN_DISPUTE_REASON)
  assert.deepEqual([dispute(short).rejected.map((r) => r.code), page(short)], [['dispute_reason_too_short'], 1])
  assert.deepEqual([dispute(enough).rejected, dispute(enough).accepted.length, page(enough)], [[], 1, 0])
  // 两边都先去掉首尾空白再数
  assert.deepEqual([dispute(` ${short} `).rejected.length, page(` ${short} `)], [1, 1])
  // 表态清单：入库端收的评议操作就是这一份，一个不多一个不少
  for (const op of REVIEW_OPS) {
    const r = validateSubmission({ form: FORM_ID, work_id: W, items: [{ kind: 'review', op, subject: 'tag:adhd', payload: { kind: 'review', reason: enough } }] }, actor(2), ctx(proposal))
    assert.deepEqual([op, r.rejected, r.accepted.length], [op, [], 1])
  }
  const other = validateSubmission({ form: FORM_ID, work_id: W, items: [{ kind: 'review', op: 'add', subject: 'tag:adhd', payload: { kind: 'review', reason: enough } }] }, actor(2), ctx(proposal))
  assert.deepEqual(other.rejected.map((r) => r.code), ['op_invalid'])
  // 页面读回草稿时认的表态也是这一份：清单里的每一种都留下；不在清单里的操作、不是字符串的、不成形的都丢掉
  for (const op of REVIEW_OPS) assert.deepEqual(reviveDraft({ votes: { 'tag:a': { op, reason: 'why' } } }).votes, { 'tag:a': { op, reason: 'why' } }, op)
  const revived = reviveDraft({ votes: { 'tag:a': { op: 'endorse' }, 'tag:b': { op: 'add' }, 'tag:c': { op: 1 }, 'tag:d': 'endorse', 'tag:e': {} } })
  assert.deepEqual(revived.votes, { 'tag:a': { op: 'endorse', reason: '' } })
})

// @spec SMT-PRIVACY-006
test('原文引文：页面放在 payload 的 quote 里，留在 issue；入库剥掉并写进回执；旧页面放在备注里的同样不存', () => {
  const quote = 'Symptoms fell by 0.42 standard deviations in the treated group'
  const draft = { ...emptyDraft(), outcome: 'ADHD-RS total score', locator: 'Table 2', direction: 'favours' as const, quote: `  ${quote}  ` }
  const items = buildItems(draft, 'o1', TEXT.zh)
  assert.deepEqual(items.map((i) => [i.kind, (i.payload as { quote?: string }).quote, 'note' in i]), [['row', quote, false]])
  // 没填就没有这一栏
  assert.ok(!('quote' in buildItems({ ...draft, quote: ' ' }, 'o1', TEXT.zh)[0]!.payload))
  const submit = (list: unknown[]) => validateSubmission({ form: FORM_ID, work_id: W, items: list }, actor(1), ctx())
  const now = submit(JSON.parse(JSON.stringify(items)) as unknown[])
  assert.deepEqual([now.accepted.length, now.rejected, now.ignored], [1, [], [{ index: 0, subject: 'row:o1', field: 'quote' }]])
  assert.equal(now.accepted[0]!.note, null)
  assert.ok(!JSON.stringify(now.accepted).includes(quote))
  // 旧页面（开着没刷新的、早先提交还没处理的）：引文在备注里。任何种类的备注都不存；断言编号不受影响
  const { quote: _moved, ...payload } = items[0]!.payload as { quote?: string }
  const old = submit([{ ...items[0]!, payload, note: quote }, { ...tag, note: quote }, { ...tag, payload: { kind: 'tag', tag: 'Sleep' }, note: '  ' }])
  assert.deepEqual([old.accepted.map((a) => a.note), old.ignored], [[null, null, null], [{ index: 0, subject: 'row:o1', field: 'note' }, { index: 1, subject: 'tag:adhd', field: 'note' }]])
  assert.equal(old.accepted[0]!.id, now.accepted[0]!.id)
  assert.ok(renderReceipt({ result: old, decisions: [], actorLogin: 'u1' }).includes('`note`'))
})
