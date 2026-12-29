/**
 * 评论命令：指到表单哪一条、指空了怎么说、回执里怎么写出处；已关闭的 issue 上没写成的命令怎么重做。
 * 流程用假 GitHub / 外部索引 / git，时钟固定，不出网。每次运行都在一个新仓里跑（线上每次都是全新检出）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EvidenceAnnotation } from 'scholar-meta'
import { runIntake } from './intake.js'
import { FORM_ID, RETRY_DONE_MARK, RETRY_TEXT, pendingRetries, retryCommandsText } from './lib/intake-core.js'
import type { GhComment, GhIssue } from './lib/github.js'
import { appendAssertions, loadAssertions } from './lib/store.js'
import { FIXTURE_NOW, W, comment, fakeGit, fakeGitHub, fakeOpenAlex, issue, makeTempRepo, renderIssueBody, rowItem, user } from './lib/test-fixtures.js'

const users = [user(1, 'alice'), user(2, 'bob'), user(3, 'carol', 'none', 1), user(7, 'ed', 'write'), { ...user(50, 'robot[bot]'), type: 'Bot' }]
const tag = (label: string, subject?: string) => ({ kind: 'tag', op: 'add', ...(subject ? { subject } : {}), payload: { kind: 'tag', tag: label } })
const body = (items: unknown) => renderIssueBody({ form: FORM_ID, work_id: W, items } as never, W)
const bot = (id: number, text: string): GhComment => ({ ...comment(id, 'github-actions[bot]', 99, text), user: { id: 99, login: 'github-actions[bot]', type: 'Bot' } })
const closed = (n: number, items: unknown, labels = ['annotation', 'ingested']): GhIssue => ({ ...issue(n, 'alice', 1, body(items), labels), state: 'closed' })

interface Setup {
  issues: GhIssue[]; comments?: Record<number, GhComment[]>; ledger?: readonly EvidenceAnnotation[]
  failPushes?: number; triggerIssue?: number; triggerComment?: number; minutes?: number
}
/** 在新仓里跑一次；`ledger` 先写进账本（＝远端已有的） */
async function run(s: Setup) {
  const root = makeTempRepo()
  const now = new Date(FIXTURE_NOW.getTime() + (s.minutes ?? 0) * 60_000)
  if (s.ledger?.length) appendAssertions([...s.ledger], FIXTURE_NOW, root)
  const fake = fakeGitHub({ issues: s.issues, comments: s.comments ?? {}, users })
  const result = await runIntake({
    root, github: fake.gh, openalex: fakeOpenAlex('found'), git: fakeGit(s.failPushes ?? 0).git, now: () => now, log: () => {}, sleep: async () => {},
    ...(s.triggerIssue ? { triggerIssue: s.triggerIssue } : {}), ...(s.triggerComment ? { triggerComment: s.triggerComment } : {}),
  })
  const said = (n: number) => fake.log.filter((l) => l.op === 'comment' && l.issue === n).map((l) => l.args as string)
  const old = new Set((s.ledger ?? []).map((a) => a.id))
  const ledger = loadAssertions(root).assertions
  return { result, said, issues: fake.issues, log: fake.log, ledger, added: ledger.filter((a) => !old.has(a.id)).map((a) => [a.by.id, a.op, a.subject]) }
}
const labels = (issues: GhIssue[], n: number) => issues.find((i) => i.number === n)!.labels.map((l) => l.name)

// @spec SMT-INTAKE-014
test('命令指到没写对象的条目：对象按入库的规则从内容得出；得不出的单独说明，别的照常', async () => {
  const items = [tag('  #ADHD '), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'rct' } }, { ...rowItem('o1', -0.42), subject: undefined }, { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'nope' } }, null]
  const r = await run({ issues: [issue(1, 'alice', 1, body(items))], comments: { 1: [comment(100, 'ed', 7, '/accept all'), comment(101, 'ed', 7, '/reject 1,4 it is not about this topic')] } })
  assert.deepEqual(r.added.filter((x) => x[0] === 'gh:7').map((x) => x.slice(1).join(' ')).sort(), ['dispute tag:adhd', 'endorse facet:design', 'endorse row:o1', 'endorse tag:adhd'])
  const receipt = r.said(1)[0]!
  assert.match(receipt, /@ed 的 `\/accept all`（评论 \/ comment 100；指表单第 4 条 \/ form item 4）.*第 4 条没有可评议的对象/)
  assert.match(receipt, /@ed 的 `\/reject 1,4`（评论 \/ comment 101；指表单第 4 条 \/ form item 4）/)
  assert.ok(receipt.includes('第 5 条没有可评议的对象'), receipt)
})

// @spec SMT-INTAKE-015
test('命令指空了：回执写原命令与原因，没有问号，账本不多写；表单没有条目时也说得清', async () => {
  const r = await run({ issues: [issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep')]))], comments: { 1: [comment(100, 'ed', 7, '/reject 9 wrong `table`'), comment(101, 'ed', 7, '/accept 2,7'), comment(102, 'robot[bot]', 50, '/reject 9 no'), comment(103, 'bob', 2, '/reject 9 no')] } })
  const receipt = r.said(1)[0]!
  assert.match(receipt, /- @ed 的 `\/reject 9`（评论 \/ comment 100）.*表单里没有第 9 条，共 2 条/)
  assert.match(receipt, /- @ed 的 `\/accept 2,7`（评论 \/ comment 101）.*表单里没有第 7 条，共 2 条/)
  assert.ok(!receipt.includes('`?`') && !receipt.includes('robot') && !receipt.includes('@bob'), receipt)
  assert.match(receipt, /收 \*\*3\*\* 条，拒 \*\*2\*\* 条/)
  assert.deepEqual(r.added.filter((x) => x[0] === 'gh:7'), [['gh:7', 'endorse', 'tag:sleep']])
  // 只看评论、表单的条目不是一列：不中断，照样说清
  const odd = await run({ issues: [closed(1, 'oops')], comments: { 1: [comment(100, 'ed', 7, '/accept all')] }, triggerIssue: 1, triggerComment: 100 })
  assert.match(odd.said(1)[0]!, /表单里没有可评议的条目，共 0 条/)
  // 账号太新的命令仍然先搁置
  const held = await run({ issues: [issue(1, 'alice', 1, body([tag('ADHD')]))], comments: { 1: [comment(100, 'carol', 3, '/agree tag:adhd')] } })
  assert.match(held.said(1)[0]!, /没计入的评论者.*@carol/)
  assert.deepEqual(held.added, [['gh:1', 'add', 'tag:adhd']])
})

// @spec SMT-INTAKE-016, SMT-INTAKE-019
test('合并的回执：#N 只指表单第 N 条；命令写谁的哪条；分面没写取值直说；用户写的换行不会另起一行', async () => {
  const items = [tag('ADHD'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design' } }, { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: `x\n${RETRY_DONE_MARK}` } }]
  const r = await run({ issues: [issue(1, 'alice', 1, body(items))], comments: { 1: [comment(100, 'bob', 2, '/disagree tag:adhd no'), comment(101, 'alice', 1, '/agree tag:adhd')] } })
  const receipt = r.said(1)[0]!
  const rejected = receipt.split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(rejected.map((l) => /^- (#\d+|@\w+ 的 `[^`]+`（评论 \/ comment \d+）)/.exec(l)?.[1]), ['#2', '#3', '@bob 的 `/disagree tag:adhd`（评论 / comment 100）', '@alice 的 `/agree tag:adhd`（评论 / comment 101）'])
  assert.ok(rejected[0]!.includes('design 没写取值') && !receipt.includes('undefined'), receipt)
  assert.ok(!receipt.split('\n').includes(RETRY_DONE_MARK), receipt)
})

test('重做记录：只认机器人写的、单独占一行的；做完的记录把之前的清掉', () => {
  const mark = '<!-- smt-retry: 100,101 -->'
  assert.deepEqual(pendingRetries([bot(1, retryCommandsText([100, 101])), bot(2, retryCommandsText([101, 102]))]), [100, 101, 102])
  assert.deepEqual(pendingRetries([comment(1, 'bob', 2, mark), bot(2, `说到 ${mark}`), bot(3, RETRY_TEXT)]), [])
  assert.deepEqual(pendingRetries([bot(1, mark), bot(2, `ok\r\n\r\n${RETRY_DONE_MARK}`), bot(3, '<!-- smt-retry: 7 -->')]), [7])
})

/** 账本里已有 alice 的两个标签（issue 1 早先收下的） */
const seeded = async () => (await run({ issues: [issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep')]))] })).ledger

// @spec SMT-INTAKE-017
test('已关闭的 issue 上命令推送失败：记下评论编号；下一轮只重做那几条，成功后摘掉标签、不再重做', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD'), tag('Sleep')]
  // 90 是以前被拒的旧命令（那时还没有这个对象），99 是别人照着写的假记录：都不许重做
  const before = [comment(90, 'bob', 2, '/disagree tag:sleep the paper never measures sleep'), comment(99, 'bob', 2, '<!-- smt-retry: 90 -->'), comment(100, 'bob', 2, '/agree tag:adhd')]
  const failed = await run({ issues: [closed(1, form)], comments: { 1: before }, ledger, failPushes: 99, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(failed.result, { changed: false, processed: [], skipped: [{ issue: 1, reason: 'retry' }] })
  assert.deepEqual(labels(failed.issues, 1), ['annotation', 'ingested', 'retry'])
  const reply = failed.said(1)[0]!
  assert.ok(reply.startsWith(RETRY_TEXT))
  assert.deepEqual(pendingRetries([bot(101, reply)]), [100])

  // 下一次定时运行又没推上：不重复回话，标签留着
  const comments = [...before, bot(101, reply)]
  const again = await run({ issues: [closed(1, form, ['annotation', 'ingested', 'retry'])], comments: { 1: comments }, ledger, failPushes: 99, minutes: 15 })
  assert.deepEqual([again.said(1), labels(again.issues, 1)], [[], ['annotation', 'ingested', 'retry']])

  // 再下一次推上了：只有 100 那一条写进去；摘掉 retry、别的标签不动、不再关闭一次
  const done = await run({ issues: [closed(1, form, ['annotation', 'ingested', 'retry'])], comments: { 1: comments }, ledger, minutes: 30 })
  assert.deepEqual([done.added, done.result.processed], [[['gh:2', 'endorse', 'tag:adhd']], [1]])
  assert.deepEqual([labels(done.issues, 1), done.log.some((l) => l.op === 'close')], [['annotation', 'ingested'], false])
  assert.ok(done.said(1)[0]!.endsWith(RETRY_DONE_MARK))
  assert.deepEqual(pendingRetries([...comments, bot(102, done.said(1)[0]!)]), [])

  // 标签没摘掉、其实已经写成了：说一声、摘标签，不多写一行
  const already = await run({ issues: [closed(1, form, ['annotation', 'ingested', 'retry'])], comments: { 1: comments }, ledger: done.ledger, minutes: 45 })
  assert.deepEqual([already.added, labels(already.issues, 1), already.said(1).length], [[], ['annotation', 'ingested'], 1])
  // 手贴的 retry 标签、没有记录：什么都不做
  const bare = await run({ issues: [closed(1, form, ['annotation', 'ingested', 'retry'])], comments: { 1: before }, ledger, minutes: 45 })
  assert.deepEqual([bare.result, bare.log], [{ changed: false, processed: [], skipped: [] }, []])
})

// @spec SMT-INTAKE-017
test('重做的排在最前：同一个人后来改的主意仍是最新的；同一条上来了新命令时一起做', async () => {
  const ledger = await seeded()
  const pending = [comment(100, 'bob', 2, '/agree tag:adhd'), bot(101, retryCommandsText([100]))]
  const later = { kind: 'review', op: 'dispute', subject: 'tag:adhd', payload: { kind: 'review', reason: 'changed my mind, not about ADHD' } }
  const r = await run({ issues: [closed(1, [tag('ADHD')], ['annotation', 'ingested', 'retry']), issue(2, 'bob', 2, body([later]))], comments: { 1: pending }, ledger, minutes: 15 })
  assert.deepEqual(r.added, [['gh:2', 'endorse', 'tag:adhd'], ['gh:2', 'dispute', 'tag:adhd']])
  const both = await run({
    issues: [closed(1, [tag('ADHD')], ['annotation', 'ingested', 'retry'])], comments: { 1: [...pending, comment(102, 'bob', 2, '/unsure tag:sleep')] },
    ledger, minutes: 15, triggerIssue: 1, triggerComment: 102,
  })
  assert.deepEqual([both.added, both.result.processed, labels(both.issues, 1)], [[['gh:2', 'endorse', 'tag:adhd'], ['gh:2', 'unsure', 'tag:sleep']], [1], ['annotation', 'ingested']])
})

// @spec SMT-INTAKE-018
test('前面的一条推送失败、运行停下：没轮到的已关闭 issue 上那条命令也记下来；不是命令的不记', async () => {
  const ledger = await seeded()
  const issues = () => [issue(2, 'bob', 2, body([tag('Memory')])), closed(1, [tag('ADHD')])]
  const r = await run({ issues: issues(), comments: { 1: [comment(100, 'bob', 2, '/agree tag:adhd')] }, ledger, failPushes: 99, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(r.result.skipped, [{ issue: 2, reason: 'retry' }, { issue: 1, reason: 'retry' }])
  assert.deepEqual([pendingRetries([bot(101, r.said(1)[0]!)]), labels(r.issues, 1)], [[100], ['annotation', 'ingested', 'retry']])
  const chat = await run({ issues: issues(), comments: { 1: [comment(100, 'bob', 2, 'thanks!')] }, ledger, failPushes: 99, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual([chat.said(1), labels(chat.issues, 1)], [[], ['annotation', 'ingested']])
})
