/**
 * 评论命令：指到表单哪一条、指空了怎么说、回执里怎么写出处；已关闭的 issue 上没写成的命令怎么重做。
 * 流程用假 GitHub / 外部索引 / git，时钟固定，不出网。每次运行都在一个新仓里跑（线上每次都是全新检出）。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { EvidenceAnnotation } from 'scholar-meta'
import { runIntake } from './intake.js'
import { FORM_ID, RETRY_IMPOSSIBLE_TEXT, RETRY_TEXT, notRedoneText, readRetries, retryCommandsText, retryDoneMark } from './lib/intake-core.js'
import type { GhComment, GhIssue } from './lib/github.js'
import { storableCard } from './lib/openalex.js'
import { appendAssertions, canonical, findEmail, loadAssertions, maskEmails, sha256 } from './lib/store.js'
import { FIXTURE_NOW, W, card, comment, fakeGit, fakeGitHub, fakeOpenAlex, issue, makeTempRepo, renderIssueBody, rowItem, user } from './lib/test-fixtures.js'

const users = [user(1, 'alice'), user(2, 'bob'), user(3, 'carol', 'none', 1), user(7, 'ed', 'write'), { ...user(50, 'robot[bot]'), type: 'Bot' }]
const tag = (label: string, subject?: string) => ({ kind: 'tag', op: 'add', ...(subject ? { subject } : {}), payload: { kind: 'tag', tag: label } })
const body = (items: unknown) => renderIssueBody({ form: FORM_ID, work_id: W, items } as never, W)
const bot = (id: number, text: string): GhComment => ({ ...comment(id, 'github-actions[bot]', 99, text), user: { id: 99, login: 'github-actions[bot]', type: 'Bot' } })
const pendingRetries = (comments: GhComment[]) => [...readRetries(comments).pending.keys()]
const print = (items: unknown) => sha256(canonical(JSON.parse(JSON.stringify({ form: FORM_ID, work_id: W, items })))).slice(0, 12)
const closed = (n: number, items: unknown, labels = ['annotation', 'ingested']): GhIssue => ({ ...issue(n, 'alice', 1, body(items), labels), state: 'closed' })

interface Setup {
  issues: GhIssue[]; comments?: Record<number, GhComment[]>; ledger?: readonly EvidenceAnnotation[]
  /** 先推成几次，之后才开始失败 */
  passPushes?: number
  failPushes?: number; triggerIssue?: number; triggerComment?: number; minutes?: number
  card?: 'found' | 'error' | 'error-once'
  /** 对某条 issue 的某种 GitHub 调用先失败几次 */
  failing?: { op: 'comment' | 'addLabels' | 'removeLabel' | 'listComments'; issue: number; times: number; after?: number }
  /** 运行报错时也看得到说了什么、标签成了什么样 */
  inspect?: (said: (n: number) => string[], issues: GhIssue[]) => void
}
/** 外部索引；`error-once` ＝ 头一次没问成，之后都好 */
const cards = (mode: 'found' | 'error' | 'error-once') => {
  if (mode !== 'error-once') return fakeOpenAlex(mode)
  let asked = 0
  const [bad, good] = [fakeOpenAlex('error'), fakeOpenAlex('found')]
  return { ...good, fetchCard: (ref: Parameters<typeof good.fetchCard>[0]) => (asked++ === 0 ? bad : good).fetchCard(ref) }
}

/** 在新仓里跑一次；`ledger` 先写进账本（＝远端已有的） */
async function run(s: Setup) {
  const root = makeTempRepo()
  const now = new Date(FIXTURE_NOW.getTime() + (s.minutes ?? 0) * 60_000)
  if (s.ledger?.length) appendAssertions([...s.ledger], FIXTURE_NOW, root)
  const fake = fakeGitHub({ issues: s.issues, comments: s.comments ?? {}, users })
  const said = (n: number) => fake.log.filter((l) => l.op === 'comment' && l.issue === n).map((l) => l.args as string)
  let left = s.failing?.times ?? 0
  let spared = s.failing?.after ?? 0
  const flaky = <A extends unknown[], T>(op: string, call: (n: number, ...a: A) => Promise<T>) => async (n: number, ...a: A): Promise<T> => {
    if (s.failing?.op === op && s.failing.issue === n && spared-- <= 0 && left-- > 0) throw new Error('502')
    return call(n, ...a)
  }
  const github = { ...fake.gh, comment: flaky('comment', fake.gh.comment), addLabels: flaky('addLabels', fake.gh.addLabels),
    removeLabel: flaky('removeLabel', fake.gh.removeLabel), listComments: flaky('listComments', fake.gh.listComments) }
  const result = await runIntake({
    root, github, openalex: cards(s.card ?? 'found'), git: fakeGit(s.failPushes ?? 0, s.passPushes ?? 0).git, now: () => now, log: () => {}, sleep: async () => {},
    ...(s.triggerIssue ? { triggerIssue: s.triggerIssue } : {}), ...(s.triggerComment ? { triggerComment: s.triggerComment } : {}),
  }).finally(() => s.inspect?.(said, fake.issues))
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
  const items = [tag('ADHD'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design' } }, { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: `x\n${retryDoneMark([1])}` } }]
  const r = await run({ issues: [issue(1, 'alice', 1, body(items))], comments: { 1: [comment(100, 'bob', 2, '/disagree tag:adhd no'), comment(101, 'alice', 1, '/agree tag:adhd')] } })
  const receipt = r.said(1)[0]!
  const rejected = receipt.split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(rejected.map((l) => /^- (#\d+|@\w+ 的 `[^`]+`（评论 \/ comment \d+）)/.exec(l)?.[1]), ['#2', '#3', '@bob 的 `/disagree tag:adhd`（评论 / comment 100）', '@alice 的 `/agree tag:adhd`（评论 / comment 101）'])
  assert.ok(rejected[0]!.includes('design 没写取值') && !receipt.includes('undefined'), receipt)
  assert.ok(!receipt.split('\n').includes(retryDoneMark([1])), receipt)
})

test('重做记录：只认入库自己的机器人写的、单独占一行的；做完的记录把之前的清掉；用户文字里带着的伪造不成', async () => {
  const mark = `<!-- smt-retry: 100,101 form=${'a'.repeat(12)} -->`
  assert.deepEqual(pendingRetries([bot(1, retryCommandsText([100, 101], 'a'.repeat(12))), bot(2, retryCommandsText([101, 102], 'b'.repeat(12)))]), [100, 101, 102])
  assert.equal(readRetries([bot(1, mark), bot(2, mark.replace(/a{12}/, 'b'.repeat(12)))]).pending.get(100), 'a'.repeat(12))
  const other = { ...bot(4, mark), user: { id: 5, login: 'other[bot]', type: 'Bot' } }
  assert.deepEqual(pendingRetries([comment(1, 'bob', 2, mark), bot(2, `说到 ${mark}`), bot(3, RETRY_TEXT), other]), [])
  assert.deepEqual(pendingRetries([bot(1, mark), bot(2, `ok\r\n\r\n${retryDoneMark([100])}`), bot(3, mark.replace('100,101', '7'))]), [101, 7])
  for (const sep of ['\n', '\r', '\u2028', '\u2029', '\u0085', '\v']) {
    const r = await run({ issues: [issue(1, 'alice', 1, body([tag('ADHD'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: `x${sep}${mark}${sep}y` } }]))] })
    assert.deepEqual(pendingRetries([bot(1, r.said(1)[0]!)]), [], JSON.stringify(sep))
  }
})

/** 账本里已有 alice 的两个标签（issue 1 早先收下的） */
const seeded = async () => (await run({ issues: [issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep')]))] })).ledger

// @spec SMT-INTAKE-017
test('已关闭的 issue 上命令推送失败：记下评论编号；下一轮只重做那几条，成功后摘掉标签、不再重做', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD'), tag('Sleep')]
  // 90 是以前被拒的旧命令（那时还没有这个对象），99 是别人照着写的假记录：都不许重做
  const before = [comment(90, 'bob', 2, '/disagree tag:sleep the paper never measures sleep'), comment(99, 'bob', 2, `<!-- smt-retry: 90 form=${'a'.repeat(12)} -->`), comment(100, 'bob', 2, '/agree tag:adhd')]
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
  assert.ok(done.said(1)[0]!.endsWith(retryDoneMark([100])))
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
  const pending = [comment(100, 'bob', 2, '/agree tag:adhd'), bot(101, retryCommandsText([100], print([tag('ADHD')])))]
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

const marked = (id: number, ids: number[], items: unknown) => bot(id, retryCommandsText(ids, print(items)))
const RETRY = ['annotation', 'ingested', 'retry']

// @spec SMT-INTAKE-017
test('重做之前表单改过：指第几条的命令不猜，请人重新发；直接写对象的照做', async () => {
  const ledger = await seeded()
  const [before, after] = [[tag('ADHD'), tag('Sleep')], [tag('Sleep'), tag('ADHD')]]
  const r = await run({ issues: [closed(1, after, RETRY)], comments: { 1: [comment(100, 'ed', 7, '/accept 1'), comment(101, 'bob', 2, '/agree tag:adhd'), marked(102, [100, 101], before)] }, ledger })
  assert.deepEqual([r.added, labels(r.issues, 1)], [[['gh:2', 'endorse', 'tag:adhd']], ['annotation', 'ingested']])
  assert.match(r.said(1)[0]!, /@ed 的 `\/accept 1`（评论 \/ comment 100）.*表单在这条命令之后改过/)
  const same = await run({ issues: [closed(1, before, RETRY)], comments: { 1: [comment(100, 'ed', 7, '/accept 1'), marked(102, [100], before)] }, ledger })
  assert.deepEqual(same.added, [['gh:7', 'endorse', 'tag:adhd']])
})

// @spec SMT-INTAKE-017
test('几条 issue 上的命令按说出来的先后重做：最后的立场仍是后说的那句；一条 issue 分成几回，做完最后一回才摘标签', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD')]
  const first = [comment(100, 'bob', 2, '/agree tag:adhd'), marked(150, [100], form), comment(300, 'bob', 2, '/unsure tag:adhd'), marked(301, [300], form)]
  const second = [comment(200, 'bob', 2, '/disagree tag:adhd not about ADHD at all'), marked(201, [200], form)]
  const issues = () => [closed(1, form, RETRY), closed(2, form, RETRY)]
  const r = await run({ issues: issues(), comments: { 2: first, 1: second }, ledger })
  assert.deepEqual(r.added.map((x) => x[1]), ['endorse', 'dispute', 'unsure'])
  assert.deepEqual([labels(r.issues, 1), labels(r.issues, 2)], [['annotation', 'ingested'], ['annotation', 'ingested']])
  assert.deepEqual([r.said(2)[0]!.endsWith(retryDoneMark([100])), r.said(2)[1]!.endsWith(retryDoneMark([300]))], [true, true])
  // 中途又推不上：一条都不算做完
  const stuck = await run({ issues: issues(), comments: { 2: first, 1: second }, ledger, failPushes: 99 })
  assert.deepEqual([stuck.said(1), stuck.said(2), labels(stuck.issues, 1), labels(stuck.issues, 2)], [[], [], RETRY, RETRY])
})

// @spec SMT-INTAKE-017
test('重做不了的如实说：评论删了、账号太新、表单读不出来，各说各的，不说「已经在账本里」；都不再重做', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD')]
  const cases: Array<[string, GhIssue, GhComment[]]> = [
    [notRedoneText(100, 'gone'), closed(1, form, RETRY), [marked(101, [100], form)]],
    [notRedoneText(100, 'held'), closed(1, form, RETRY), [comment(100, 'carol', 3, '/agree tag:adhd'), marked(101, [100], form)]],
    [notRedoneText(100, 'tier'), closed(1, form, RETRY), [comment(100, 'bob', 2, '/accept 1'), marked(101, [100], form)]],
    [RETRY_IMPOSSIBLE_TEXT, { ...closed(1, form, RETRY), body: '' }, [comment(100, 'bob', 2, '/agree tag:adhd'), marked(101, [100], form)]],
  ]
  for (const [text, one, comments] of cases) {
    const r = await run({ issues: [one], comments: { 1: comments }, ledger })
    assert.deepEqual([r.added, r.said(1), labels(r.issues, 1)], [[], [`${text}\n\n${retryDoneMark([100])}`], ['annotation', 'ingested']])
  }
  // 说过「都有结论了」、只是标签没摘成：下一轮补摘，不再说话
  const left = await run({ issues: [closed(1, form, RETRY)], comments: { 1: [comment(100, 'bob', 2, '/agree tag:adhd'), marked(101, [100], form), bot(102, retryDoneMark([100]))] }, ledger })
  assert.deepEqual([left.added, left.said(1), labels(left.issues, 1)], [[], [], ['annotation', 'ingested']])
})

// @spec SMT-INTAKE-020
test('已关闭的 issue 上命令要补名片而外部索引没问成：记下来下一轮重做，不丢', async () => {
  const form = [tag('ADHD')]
  const bind = comment(100, 'ed', 7, '/bind adhd openalex:T10136 ADHD')
  const r = await run({ issues: [closed(1, form)], comments: { 1: [bind] }, triggerIssue: 1, triggerComment: 100, card: 'error' })
  assert.deepEqual([r.added, labels(r.issues, 1), r.result.skipped], [[], RETRY, [{ issue: 1, reason: 'deferred' }]])
  assert.match(r.said(1)[0]!, /不是「没有这篇」/)
  const next = await run({ issues: [closed(1, form, RETRY)], comments: { 1: [bind, bot(101, r.said(1)[0]!)] }, minutes: 15 })
  assert.deepEqual([next.added, labels(next.issues, 1)], [[['gh:7', 'add', 'binding:adhd']], ['annotation', 'ingested']])
})

// @spec SMT-INTAKE-018
test('记录没写成功会再试；前一条 issue 说不出话时，后面没轮到的照样记下来，最后运行报错', async () => {
  const ledger = await seeded()
  const setup = (failing: { op: 'comment' | 'addLabels' | 'removeLabel' | 'listComments'; issue: number; times: number; after?: number }) => ({
    issues: [issue(2, 'bob', 2, body([tag('Memory')])), closed(1, [tag('ADHD')])], comments: { 1: [comment(100, 'bob', 2, '/agree tag:adhd')] },
    ledger, failPushes: 99, triggerIssue: 1, triggerComment: 100, failing,
  })
  for (const op of ['comment', 'addLabels', 'listComments'] as const) {
    const r = await run(setup({ op, issue: 1, times: 2 }))
    assert.deepEqual([pendingRetries([bot(101, r.said(1)[0]!)]), labels(r.issues, 1)], [[100], RETRY], op)
  }
  const seen: { said?: string[]; labels?: string[] } = {}
  await assert.rejects(run({ ...setup({ op: 'comment', issue: 2, times: 99 }), inspect: (said, issues) => { seen.said = said(1); seen.labels = labels(issues, 1) } }), /没处理完：#2/)
  assert.deepEqual([pendingRetries([bot(101, seen.said![0]!)]), seen.labels], [[100], RETRY])
})

// @spec SMT-INTAKE-015
test('命令指第 0 条：同样说没有这一条；分面写着对象自带的名字：说没有可评议的对象，别的照常', async () => {
  const items = [tag('ADHD'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'constructor', value: 'x' } }]
  const r = await run({ issues: [closed(1, items)], comments: { 1: [comment(100, 'ed', 7, '/accept 1,0,2')] }, ledger: await seeded(), triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(r.added, [['gh:7', 'endorse', 'tag:adhd']])
  assert.ok(r.said(1)[0]!.includes('表单里没有第 0 条，共 2 条') && r.said(1)[0]!.includes('第 2 条没有可评议的对象'), r.said(1)[0]!)
})

// @spec SMT-INTAKE-017
test('分几回重做、中间又推不上：做成的那一回当场销掉，评论之后改了也不再写第二次；有结论的不会每轮重复回话', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD')]
  const two = [comment(100, 'bob', 2, '/agree tag:adhd'), marked(150, [100, 300], form), comment(300, 'bob', 2, '/unsure tag:adhd')]
  const one = [comment(200, 'bob', 2, '/disagree tag:adhd not about ADHD at all'), marked(201, [200], form)]
  const issues = () => [closed(1, form, RETRY), closed(2, form, RETRY)]
  const r = await run({ issues: issues(), comments: { 2: two, 1: one }, ledger, passPushes: 1, failPushes: 99 })
  assert.deepEqual([r.said(2).length, labels(r.issues, 2)], [1, RETRY])
  const after = [{ ...two[0]!, body: '/agree tag:sleep' }, ...two.slice(1), bot(301, r.said(2)[0]!)]
  assert.deepEqual(pendingRetries(after), [300])
  // 远端只有推成的那一行；没推成的那行留在上次的检出里，跟着丢了
  const remote = r.ledger.filter((a) => a.source.comment !== 200)
  const next = await run({ issues: issues(), comments: { 2: after, 1: one }, ledger: remote, minutes: 15 })
  assert.deepEqual(next.added, [['gh:2', 'dispute', 'tag:adhd'], ['gh:2', 'unsure', 'tag:adhd']])
})

// @spec SMT-INTAKE-020
test('同一轮里名片先没问成、后来通了：后说的那句不抢先写，下一轮按先后重做', async () => {
  const form = [tag('ADHD')]
  const said = { 1: [comment(100, 'ed', 7, '/bind adhd openalex:T10136 ADHD'), marked(101, [100], form)], 2: [comment(200, 'ed', 7, '/bind adhd none'), marked(201, [200], form)] }
  const issues = () => [closed(1, form, RETRY), closed(2, form, RETRY)]
  const r = await run({ issues: issues(), comments: said, card: 'error-once' })
  assert.deepEqual([r.added, r.said(1), r.said(2)], [[], [], []])
  const next = await run({ issues: issues(), comments: said, minutes: 15 })
  const bound = next.ledger.filter((a) => a.kind === 'binding').map((a) => (a.payload as { topic: { id: string } | null }).topic?.id ?? null)
  assert.deepEqual(bound, ['openalex:T10136', null])
})

// @spec SMT-INTAKE-017
test('一部分重做成了、一部分找不到：回执逐条说；另一条 issue 的旧标签摘不掉，不挡这次的命令', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD')]
  const mixed = [comment(100, 'bob', 2, '/agree tag:adhd'), marked(101, [100, 200], form)]
  const r = await run({ issues: [closed(1, form, RETRY)], comments: { 1: mixed }, ledger })
  assert.deepEqual([r.added, r.said(1)[0]!.includes(notRedoneText(200, 'gone')), r.said(1)[0]!.includes('comment 100：')], [[['gh:2', 'endorse', 'tag:adhd']], true, false])
  const stale = [marked(101, [90], form), bot(102, retryDoneMark([90]))]
  const go = await run({
    issues: [closed(2, form, RETRY), closed(1, form)], comments: { 2: stale, 1: [comment(100, 'bob', 2, '/agree tag:adhd')] },
    ledger, triggerIssue: 1, triggerComment: 100, failing: { op: 'removeLabel', issue: 2, times: 1 },
  })
  assert.deepEqual(go.added, [['gh:2', 'endorse', 'tag:adhd']])
})

// @spec SMT-INTAKE-018
test('排在前面的重做中途出错（读评论、说话、摘标签）：本次触发的命令不丢，要么当场写成，要么记下来下一轮写成', async () => {
  const ledger = await seeded()
  const form = [tag('ADHD')]
  const fresh = comment(200, 'bob', 2, '/agree tag:adhd')
  const redo = [marked(101, [100], form)] // 原评论已经删了
  const cases = [
    { op: 'removeLabel', times: 1 }, { op: 'listComments', times: 1 }, { op: 'listComments', times: 99 }, { op: 'listComments', times: 1, after: 1 }, { op: 'comment', times: 99 },
  ] as const
  for (const failing of cases) {
    const seen: { said?: string[]; issues?: GhIssue[] } = {}
    const setup: Setup = {
      issues: [closed(2, form, RETRY), closed(1, form)], comments: { 2: redo, 1: [fresh] }, ledger, triggerIssue: 1, triggerComment: 200,
      failing: { ...failing, issue: 2 }, inspect: (said, issues) => { Object.assign(seen, { said: said(1), issues }) },
    }
    const first = await run(setup).catch(() => null)
    if (first) { assert.deepEqual(first.added, [['gh:2', 'endorse', 'tag:adhd']], JSON.stringify(failing)); continue }
    assert.deepEqual([pendingRetries([bot(201, seen.said![0]!)]), labels(seen.issues!, 1)], [[200], RETRY], JSON.stringify(failing))
    const next = await run({ issues: seen.issues!, comments: { 2: redo, 1: [fresh, bot(201, seen.said![0]!)] }, ledger, minutes: 15 })
    assert.deepEqual(next.added, [['gh:2', 'endorse', 'tag:adhd']], JSON.stringify(failing))
  }
})

// @spec SMT-INTAKE-021
test('改了已处理过的 issue 正文：旧命令不按新正文重跑；之后新发的命令照常', async () => {
  const ledger = await seeded()
  const swapped = [tag('Sleep'), tag('ADHD')]
  const old = comment(100, 'ed', 7, '/reject 1 it is not about this topic')
  const edited = await run({ issues: [closed(1, swapped)], comments: { 1: [old] }, ledger, triggerIssue: 1 })
  assert.deepEqual([edited.added, edited.said(1), edited.result.processed], [[], [], []])
  const fresh = comment(101, 'bob', 2, '/agree tag:adhd')
  const next = await run({ issues: [closed(1, swapped)], comments: { 1: [old, fresh] }, ledger, triggerIssue: 1, triggerComment: 101 })
  assert.deepEqual(next.added, [['gh:2', 'endorse', 'tag:adhd']])
  // 没处理完就关掉的（没有已入库 / 已拒收的标签）：它的命令还没人看过，照跑
  const unfinished = closed(3, [], ['annotation'])
  const late = await run({ issues: [unfinished], comments: { 3: [comment(102, 'bob', 2, '/agree tag:adhd')] }, ledger, triggerIssue: 3 })
  assert.deepEqual(late.added, [['gh:2', 'endorse', 'tag:adhd']])
  // 写进账本以后再改正文：不管标签有没有打上，都不照新次序再评一次
  const reject = comment(103, 'ed', 7, '/reject 1 it is not about this topic')
  for (const make of [(items: unknown) => closed(4, items, ['annotation']), (items: unknown) => issue(4, 'alice', 1, body(items))]) {
    const first = await run({ issues: [make([tag('ADHD'), tag('Sleep')])], comments: { 4: [reject] }, ledger, triggerIssue: 4 })
    assert.ok(first.added.some(([by, , subject]) => by === 'gh:7' && subject === 'tag:adhd'), JSON.stringify(first.added))
    const again = await run({ issues: [make([tag('Sleep'), tag('ADHD')])], comments: { 4: [reject] }, ledger: first.ledger, triggerIssue: 4 })
    assert.deepEqual(again.added, [])
    // 迟到的评论事件同样不评第二次
    const late = await run({ issues: [closed(4, [tag('Sleep'), tag('ADHD')])], comments: { 4: [reject] }, ledger: first.ledger, triggerIssue: 4, triggerComment: 103 })
    assert.deepEqual(late.added, [])
  }
  // 记过要重做的命令，issue 重新打开后整条重跑：表单改过就不猜
  const noted = bot(104, retryCommandsText([103], print([tag('ADHD'), tag('Sleep')])))
  const reopened = await run({ issues: [issue(4, 'alice', 1, body([tag('Sleep'), tag('ADHD')]), ['annotation', 'retry'])], comments: { 4: [reject, noted] }, ledger, triggerIssue: 4 })
  assert.deepEqual(reopened.added.filter(([by]) => by === 'gh:7'), [])
  // 前一条推送失败、运行提前停下：没处理完就关掉的那条，命令要记下来下一轮重做
  const stopped = await run({ issues: [issue(2, 'alice', 1, body([tag('Memory')])), unfinished], comments: { 3: [comment(102, 'bob', 2, '/agree tag:adhd')] }, ledger, failPushes: 99, triggerIssue: 3 })
  assert.deepEqual(pendingRetries(stopped.said(3).map((text, i) => bot(200 + i, text))), [102])
})

// @spec SMT-PRIVACY-007
test('带邮箱的条目不进账本：理由、标签都查；回执只露首字母与域名，别的条目照收', async () => {
  const ledger = await seeded()
  const items = [tag('Sleep'), tag('write someone@example.org')]
  const r = await run({ issues: [issue(2, 'alice', 1, body(items))], comments: { 2: [comment(100, 'bob', 2, '/disagree tag:adhd please ask someone@example.org about it')] }, ledger })
  assert.deepEqual(r.added, [['gh:1', 'add', 'tag:sleep']])
  const receipt = r.said(2)[0]!
  assert.equal(receipt.split('s…@example.org').length, 3, receipt)
  assert.ok(!receipt.includes('someone@') && !JSON.stringify(r.ledger).includes('example.org'), receipt)
})

// @spec SMT-PRIVACY-007
test('回执引到的命令与条目：邮箱同样遮掉；少见的写法也认得，版本号不算', async () => {
  const ledger = await seeded()
  const items = [{ ...tag('reader@example.org'), note: 'x' }, tag("reader'@example.org"), tag('"reader name"@example.org'), tag('读者@example.org')]
  const r = await run({ issues: [issue(2, 'alice', 1, body(items))], comments: { 2: [comment(100, 'ed', 7, '/bind reader@example.org none\n/accept 1\n/reject 9 ask reader@example.org')] }, ledger })
  assert.deepEqual(r.added, [])
  const said = r.said(2).join('\n')
  assert.ok(said.includes('r…@example.org') && !/reader|读者/.test(said), said)
  for (const good of ['doi:10.1234/lib@1.2.3', 'https://cdn.example.org/lib@1.2.3/index.js', '@someone', 'r…@example.org']) assert.equal(findEmail(good), null, good)
  for (const bad of ['somebody@foo.भारत', `"${'x'.repeat(60)}"@example.org`, '"a\\"b"@example.org']) assert.ok(findEmail(bad) && findEmail(JSON.stringify({ t: bad })), bad)
  assert.equal(findEmail(JSON.stringify({ title: '@example.org' })), null)
  assert.equal(maskEmails('a@example.org clara@example.org'), 'a…@example.org c…@example.org')
  assert.equal(maskEmails('"a\u2028b"@example.org'), '"…@example.org')
  assert.equal(maskEmails('alice@example.org|bob@example.net'), 'a…@example.org|…@example.net')
  // 几千个不同的邮箱也要很快
  const many = Array.from({ length: 20_000 }, (_, i) => `u${i}@example.org`).join(' ')
  const t0 = performance.now()
  assert.equal(findEmail(maskEmails(many)), null)
  assert.ok(performance.now() - t0 < 5000)
  assert.equal(maskEmails('a@b.org, c.d@e.org; a@b.org'), 'a…@b.org, c…@e.org; a…@b.org')
})

// @spec SMT-PRIVACY-007
test('外部索引给的名片里有邮箱：遮掉再存，标识不动', () => {
  const c = storableCard({ ...card, title: 'Reply to someone@example.org' })
  assert.equal(c.title, 'Reply to s…@example.org')
  assert.deepEqual(c, { ...card, abstract: null, title: c.title })
  assert.equal(storableCard({ ...card, doi: '10.1234/reader@example.org' }).doi, null)
  assert.equal(storableCard({ ...card, id: 'openalex:bob@example.net' }).id, null)
})
