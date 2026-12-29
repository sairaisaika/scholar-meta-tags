/**
 * 特征测试（只钉现状，不带规格标记）：入库流程的九个出口各一例，加上正常出口的几种走法。每一例钉住：
 * 运行结果（处理了哪条、跳过哪条与原因、有没有改动）、对 issue 说了什么与做了什么（评论全文、标签、关闭）、git 命令、
 * 写进仓里的每一行（断言编号与时刻、名片、登录名快照）。时钟固定，所以时刻是「给的时刻起每步加一毫秒」。
 * 九个出口：① 作者查不到 ② 正文没有机器读的部分（或不是 JSON）③ 只看评论时作品键认不出 ④ 正文的作品键认不出
 * ⑤ 账号太新搁置 ⑥ 只看评论而没有新东西 ⑦ 名片没问成、延后 ⑧ 推送失败 ⑨ 正常做完（收下 / 全拒 / 幂等 / 只看评论 / 试运行 / 不用 git / 查无此文）。
 * 现状里只有搁置与延后两个出口会把这条 issue 刚收下的断言从本次运行的内存里撤掉（后面的 issue 因此评不到它）——照现状钉。
 * 另有一条钉只看评论与评论命令的四处分支（直接写断言，不进快照）。
 * 末尾另钉回执文字全表与每种拒收的原文。快照在 `intake-exits.snap.json`；有意改了就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_STUDY_DESIGNS, resolveAnnotations } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import type { GhComment, GhIssue } from './lib/github.js'
import { DEFERRED_TEXT, FORM_ID, HOLD_TEXT, NO_PAYLOAD_TEXT, REJECT_TEXT, RETRY_TEXT, renderReceipt, validateCommand, validateSubmission } from './lib/intake-core.js'
import type { Actor, IntakeContext } from './lib/intake-core.js'
import { loadAssertions, loadConfig, loadVocab, policyOf } from './lib/store.js'
import { FROZEN_T0 as T0, comment, fakeGit, fakeGitHub, fakeOpenAlex, hashTree, issue, makeFrozenRepo, matchSnapshot, reExtractItem, renderIssueBody, rowContext, rowItem } from './lib/test-fixtures.js'
import type { FakeUser } from './lib/test-fixtures.js'
import { LABELS, runIntake } from './intake.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'intake-exits.snap.json')
const W = 'doi:10.1016/j.jad.2020.01.001'
const u = (id: number, login: string, permission: FakeUser['permission'] = 'none', created_at = '2020-01-01T00:00:00Z', type = 'User'): FakeUser => ({ id, login, type, created_at, permission })
const USERS = [u(1, 'alice'), u(2, 'bob'), u(3, 'carol', 'none', new Date(T0 - 86_400_000).toISOString()), u(7, 'ed', 'write'), u(9, 'root', 'admin'), u(50, 'robot[bot]', 'none', '2020-01-01T00:00:00Z', 'Bot')]
const tag = (label: string) => ({ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: label } })
const endorse = (subject: string) => ({ kind: 'review', op: 'endorse', subject, payload: { kind: 'review', reason: null } })
const body = (items: unknown[], work = W) => renderIssueBody({ form: FORM_ID, work_id: work, items }, work)

interface Scenario { issues: GhIssue[]; comments?: Record<number, GhComment[]>; openalex?: 'found' | 'not_found' | 'error'; failPushes?: number; git?: boolean; dry?: boolean; triggerIssue?: number; triggerComment?: number; root?: string }

/** 跑一次入库，回要钉的全部东西 */
async function exit(s: Scenario) {
  const root = s.root ?? makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  const fake = fakeGitHub({ issues: s.issues, comments: s.comments ?? {}, users: USERS })
  const git = fakeGit(s.failPushes ?? 0)
  const logs: string[] = []
  const waits: number[] = []
  const run = await runIntake({
    root, github: fake.gh, openalex: fakeOpenAlex(s.openalex ?? 'found'), git: s.git === false ? null : git.git, now: () => new Date(T0), log: (l) => logs.push(l), sleep: async (ms) => { waits.push(ms) },
    ...(s.triggerIssue ? { triggerIssue: s.triggerIssue } : {}), ...(s.triggerComment ? { triggerComment: s.triggerComment } : {}), ...(s.dry ? { dry: true } : {}),
  })
  const ledger = loadAssertions(root).assertions
  const read = (rel: string) => { try { return readFileSync(join(root, rel), 'utf8') } catch { return null } }
  const data = hashTree(join(root, 'data'))
  return {
    root,
    pinned: {
      run,
      github: fake.log,
      issues: fake.issues.map((i) => ({ number: i.number, state: i.state, labels: i.labels.map((l) => l.name) })),
      git: git.calls.map((c) => c.map((a) => (a.startsWith(root) ? a.slice(root.length + 1) : a))),
      waits,
      logs,
      ledger,
      works: Object.keys(data).filter((f) => f.startsWith('works/')).map((f) => readFileSync(join(root, 'data', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown)),
      actors: read('data/actors.jsonl'),
      data,
    },
  }
}
const untouched = (p: Awaited<ReturnType<typeof exit>>['pinned']) => { assert.deepEqual(p.ledger, []); assert.equal(p.actors, ''); assert.deepEqual(p.git, []) }

test('出口 ①②③④⑥：不写任何东西的五个出口', async () => {
  const ghost = issue(1, 'ghost', 404, body([tag('ADHD')]))
  const a = await exit({ issues: [ghost] })
  assert.deepEqual(a.pinned.run, { changed: false, processed: [], skipped: [{ issue: 1, reason: 'author_not_found' }] })
  assert.deepEqual(a.pinned.github, [])
  untouched(a.pinned)

  const b = await exit({ issues: [issue(1, 'alice', 1, 'hello, no payload'), issue(2, 'alice', 1, '### 机器读的部分（请勿手改）\n\n```json\n{oops\n```')] })
  assert.deepEqual(b.pinned.run.skipped, [{ issue: 1, reason: 'no_payload' }, { issue: 2, reason: 'bad_json' }])
  untouched(b.pinned)

  // ③ 已经处理过的 issue 上来了一条评论，而它正文里的作品键认不出：一句不回
  const closed = (n: number, text: string) => ({ ...issue(n, 'alice', 1, text, ['annotation', 'ingested']), state: 'closed' as const })
  const c = await exit({ issues: [closed(1, body([tag('ADHD')], 'isbn:9780000000000'))], comments: { 1: [comment(100, 'bob', 2, '/agree tag:adhd')] }, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(c.pinned.run, { changed: false, processed: [], skipped: [{ issue: 1, reason: 'work_unresolved' }] })
  assert.deepEqual(c.pinned.github, [])
  untouched(c.pinned)

  // ④ 正文的作品键认不出：回执、标 rejected、关闭；算处理过
  const d = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')], 'isbn:9780000000000'))] })
  assert.deepEqual(d.pinned.run, { changed: false, processed: [1], skipped: [] })
  untouched(d.pinned)

  // ⑥ 只看评论：触发的那条不是命令 ⇒ 没有新东西，一句不回
  const e = await exit({ issues: [closed(1, body([tag('ADHD')]))], comments: { 1: [comment(100, 'bob', 2, 'thanks!'), comment(101, 'bob', 2, '/agree tag:adhd')] }, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(e.pinned.run, { changed: false, processed: [], skipped: [{ issue: 1, reason: 'nothing_new' }] })
  assert.deepEqual(e.pinned.github, [])
  untouched(e.pinned)

  matchSnapshot(SNAP, '① author_not_found', a.pinned)
  matchSnapshot(SNAP, '② no_payload / bad_json', b.pinned)
  matchSnapshot(SNAP, '③ work_unresolved（只看评论）', c.pinned)
  matchSnapshot(SNAP, '④ work_unresolved（正文）', d.pinned)
  matchSnapshot(SNAP, '⑥ nothing_new', e.pinned)
})

test('出口 ⑤ 搁置、⑦ 延后：不写、不关闭，并且把刚收下的从这次运行里撤掉（后面的 issue 评不到）；已有标签时不重复回话', async () => {
  // carol 账号太新：搁置。bob 的下一条去认可 carol 提的标签 ⇒ 对象不存在（已撤掉）
  const held = await exit({ issues: [issue(1, 'carol', 3, body([tag('Sleep')])), issue(2, 'bob', 2, body([endorse('tag:sleep')]))], comments: { 1: [comment(100, 'bob', 2, '/agree tag:sleep')] } })
  assert.deepEqual(held.pinned.run, { changed: false, processed: [2], skipped: [{ issue: 1, reason: 'held' }] })
  assert.deepEqual(held.pinned.issues, [{ number: 1, state: 'open', labels: ['annotation', 'held'] }, { number: 2, state: 'closed', labels: ['annotation', 'rejected'] }])
  untouched(held.pinned)
  matchSnapshot(SNAP, '⑤ held（后一条评不到被搁置的）', held.pinned)

  const heldAgain = await exit({ issues: [issue(1, 'carol', 3, body([tag('Sleep')]), ['annotation', 'held'])] })
  assert.deepEqual(heldAgain.pinned.github, [])
  matchSnapshot(SNAP, '⑤ held（已有标签，不重复回话）', heldAgain.pinned)

  // 维护者 /approve 放行；贡献者的 /approve 不算
  const notApproved = await exit({ issues: [issue(1, 'carol', 3, body([tag('Sleep')]), ['annotation', 'held'])], comments: { 1: [comment(100, 'bob', 2, '/approve')] } })
  assert.deepEqual(notApproved.pinned.run.skipped, [{ issue: 1, reason: 'held' }])
  const approved = await exit({ issues: [issue(1, 'carol', 3, body([tag('Sleep')]), ['annotation', 'held'])], comments: { 1: [comment(100, 'root', 9, '/approve')] } })
  assert.deepEqual(approved.pinned.run, { changed: true, processed: [1], skipped: [] })
  matchSnapshot(SNAP, '⑤→⑨ held 后被 /approve 放行', approved.pinned)

  // 名片没问成：延后。bob 的下一条去认可 alice 刚提的标签 ⇒ 对象不存在（已撤掉）
  const deferred = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')])), issue(2, 'bob', 2, body([endorse('tag:adhd')]))], openalex: 'error' })
  assert.deepEqual(deferred.pinned.run, { changed: false, processed: [2], skipped: [{ issue: 1, reason: 'deferred' }] })
  assert.deepEqual(deferred.pinned.issues, [{ number: 1, state: 'open', labels: ['annotation', 'deferred'] }, { number: 2, state: 'closed', labels: ['annotation', 'rejected'] }])
  untouched(deferred.pinned)
  matchSnapshot(SNAP, '⑦ deferred（后一条评不到被延后的）', deferred.pinned)
  const deferredAgain = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')]), ['annotation', 'deferred'])], openalex: 'error' })
  assert.deepEqual(deferredAgain.pinned.github, [])
})

test('出口 ⑧ 推送失败：退避三次后标 retry、不关闭、后面的不再处理；文件已经写在工作区里（现状）', async () => {
  const r = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')])), issue(2, 'bob', 2, body([tag('Sleep')]))], failPushes: 99 })
  assert.deepEqual(r.pinned.run, { changed: false, processed: [], skipped: [{ issue: 1, reason: 'retry' }] })
  assert.deepEqual(r.pinned.waits, [5000, 15000, 45000])
  assert.deepEqual(r.pinned.issues, [{ number: 1, state: 'open', labels: ['annotation', 'retry'] }, { number: 2, state: 'open', labels: ['annotation'] }])
  assert.equal(r.pinned.ledger.length, 1)
  matchSnapshot(SNAP, '⑧ retry', r.pinned)
  // 第一次推不上、第二次推上：照常做完
  const once = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')]))], failPushes: 1 })
  assert.deepEqual(once.pinned.run, { changed: true, processed: [1], skipped: [] })
  assert.deepEqual(once.pinned.waits, [5000])
})

test('出口 ⑨ 正常做完：收下并关闭（含评论命令）；时刻严格递增；全拒；幂等；只看评论；试运行；不用 git；查无此文', async () => {
  const full = await exit({
    issues: [
      issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'rct', locator: 'Methods', quote: 'do not store me' } }, rowItem('o1', -0.42, { reviewed: true }), { kind: 'nonsense', op: 'add', payload: {} }]), ['annotation', 'retry']),
      issue(2, 'bob', 2, body([endorse('tag:adhd'), reExtractItem('o1', -0.421)])),
    ],
    comments: { 1: [
      comment(100, 'bob', 2, '/disagree tag:sleep the paper never measures sleep'), comment(101, 'alice', 1, '/agree tag:adhd'), comment(102, 'bob', 2, 'just chatting'),
      comment(103, 'ed', 7, '/accept 3'), comment(104, 'ed', 7, '/bind ADHD openalex:T10537 Attention Deficit Hyperactivity Disorder'), comment(105, 'bob', 2, '/bind sleep none'),
      comment(106, 'robot[bot]', 50, '/agree tag:adhd'), comment(107, 'carol', 3, '/agree tag:adhd'), comment(108, 'ed', 7, '/reject 9 no such item'), comment(109, 'bob', 2, '/unsure row:o1'),
    ] },
  })
  assert.deepEqual(full.pinned.run, { changed: true, processed: [1, 2], skipped: [] })
  const ats = full.pinned.ledger.map((x) => Date.parse(x.at))
  // 每条 issue 的正文是一个时刻，每条评论命令再各加一毫秒；后一条 issue 比前一条的最后一步还晚
  assert.deepEqual([...new Set(ats)], [...new Set(ats)].sort((x, y) => x - y))
  assert.equal(ats[0], T0)
  assert.deepEqual([...new Set(ats)].map((x) => x - T0), [0, 1, 3, 4, 7, 8])
  assert.deepEqual(full.pinned.issues, [{ number: 1, state: 'closed', labels: ['annotation', 'ingested'] }, { number: 2, state: 'closed', labels: ['annotation', 'ingested'] }])
  matchSnapshot(SNAP, '⑨ 收下并关闭（两条 issue、十条评论）', full.pinned)

  // 同一个仓再来一遍同样的 issue（没标 ingested）：全是幂等跳过，仍标 ingested、关闭，不写不推
  const again = await exit({ root: full.root, issues: [issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep')]))] })
  assert.deepEqual(again.pinned.run, { changed: false, processed: [1], skipped: [] })
  assert.deepEqual(again.pinned.git, [])
  assert.deepEqual(again.pinned.ledger, full.pinned.ledger)
  matchSnapshot(SNAP, '⑨ 幂等：同样的正文再来一遍', { run: again.pinned.run, github: again.pinned.github, issues: again.pinned.issues })

  // 只看评论：已关闭的 issue 上来了一条新命令 ⇒ 收下、回执，不动标签、不关闭
  const closed = { ...issue(1, 'alice', 1, body([tag('ADHD'), tag('Sleep')]), ['annotation', 'ingested']), state: 'closed' as const }
  const cmd = await exit({ root: full.root, issues: [closed], comments: { 1: [comment(100, 'bob', 2, '/disagree tag:sleep the paper never measures sleep'), comment(200, 'bob', 2, '/unsure tag:adhd')] }, triggerIssue: 1, triggerComment: 200 })
  assert.deepEqual(cmd.pinned.run, { changed: true, processed: [1], skipped: [] })
  assert.deepEqual(cmd.pinned.github.map((l) => l.op), ['comment'])
  assert.equal(cmd.pinned.ledger.length, full.pinned.ledger.length + 1)
  matchSnapshot(SNAP, '⑨ 只看评论：一条新命令', { run: cmd.pinned.run, github: cmd.pinned.github, git: cmd.pinned.git, added: cmd.pinned.ledger.filter((x) => !full.pinned.ledger.some((y) => y.id === x.id)) })

  // 全拒：没有一条收下 ⇒ rejected、not_planned，不问名片
  const rejected = await exit({ issues: [issue(1, 'alice', 1, body([endorse('tag:nothing'), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'nope' } }]), ['annotation', 'held', 'deferred'])], openalex: 'error' })
  assert.deepEqual(rejected.pinned.run, { changed: false, processed: [1], skipped: [] })
  untouched(rejected.pinned)
  matchSnapshot(SNAP, '⑨ 全拒', rejected.pinned)

  // 试运行：只打印；不用 git：写了就算改动；查无此文：照收，名片为空
  const dry = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')])), issue(2, 'alice', 1, 'no payload')], dry: true })
  assert.deepEqual(dry.pinned.run, { changed: true, processed: [1], skipped: [{ issue: 2, reason: 'no_payload' }] })
  assert.deepEqual(dry.pinned.github, [])
  untouched(dry.pinned)
  matchSnapshot(SNAP, '⑨ 试运行', dry.pinned)
  const noGit = await exit({ issues: [issue(1, 'alice', 1, body([tag('ADHD')]))], git: false, openalex: 'not_found' })
  assert.deepEqual(noGit.pinned.run, { changed: true, processed: [1], skipped: [] })
  matchSnapshot(SNAP, '⑨ 不用 git、查无此文', noGit.pinned)
})

test('只看评论与评论命令的四处分支：后一条命令评得到前一条提出的对象；命令被拒仍回执；正文解析不出时不说话；触发的是 PR 不排队', async () => {
  const closed = (n: number, text: string, labels = ['annotation', 'ingested']) => ({ ...issue(n, 'alice', 1, text, labels), state: 'closed' as const })

  // 同一条 issue、同一次运行：ed 的 /bind 提出绑定，root 紧跟着认可它——后一条命令要看得到前一条刚收下的
  const chain = await exit({
    issues: [issue(1, 'alice', 1, body([tag('ADHD')]))],
    comments: { 1: [comment(100, 'ed', 7, '/bind ADHD openalex:T10537 Attention Deficit Hyperactivity Disorder'), comment(101, 'root', 9, '/agree binding:adhd')] },
  })
  assert.deepEqual(chain.pinned.run, { changed: true, processed: [1], skipped: [] })
  assert.deepEqual(chain.pinned.ledger.map((x) => [x.by.id, x.kind, x.op, x.subject, Date.parse(x.at) - T0]), [
    ['gh:1', 'tag', 'add', 'tag:adhd', 0], ['gh:7', 'binding', 'add', 'binding:adhd', 1], ['gh:9', 'review', 'endorse', 'binding:adhd', 2],
  ])
  const receipt = chain.pinned.github.find((l) => l.op === 'comment')!.args as string
  assert.ok(!receipt.includes(REJECT_TEXT.subject_unknown.zh), receipt)
  assert.ok(receipt.includes('@alice @ed @root'), receipt)

  // 只看评论、触发的那条命令被拒收（对象不存在）：照样回执，算处理过；不写、不动标签、不关闭
  const refused = await exit({ issues: [closed(1, body([tag('ADHD')]))], comments: { 1: [comment(100, 'bob', 2, '/agree tag:nothing')] }, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(refused.pinned.run, { changed: false, processed: [1], skipped: [] })
  assert.deepEqual(refused.pinned.github.map((l) => l.op), ['comment'])
  const refusal = refused.pinned.github[0]!.args as string
  assert.ok(refusal.includes(REJECT_TEXT.subject_unknown.zh) && refusal.includes('tag:nothing') && refusal.includes('@bob'), refusal)
  assert.deepEqual(refused.pinned.issues, [{ number: 1, state: 'closed', labels: ['annotation', 'ingested'] }])
  untouched(refused.pinned)

  // 只看评论而正文解析不出（没有机器读的部分 / 不是 JSON）：不说话、不打标签、不关闭，只记成跳过
  for (const [text, reason] of [['hello, no payload', 'no_payload'], ['### 机器读的部分（请勿手改）\n\n```json\n{oops\n```', 'bad_json']] as const) {
    const quiet = await exit({ issues: [closed(1, text)], comments: { 1: [comment(100, 'bob', 2, '/agree tag:adhd')] }, triggerIssue: 1, triggerComment: 100 })
    assert.deepEqual(quiet.pinned.run, { changed: false, processed: [], skipped: [{ issue: 1, reason }] })
    assert.deepEqual(quiet.pinned.github, [])
    assert.deepEqual(quiet.pinned.issues, [{ number: 1, state: 'closed', labels: ['annotation', 'ingested'] }])
    untouched(quiet.pinned)
  }

  // 触发这次运行的是一条 PR（带着 annotation 标签、正文与评论都像模像样）：不排队，什么都不做
  const pr = { ...closed(1, body([tag('ADHD')]), ['annotation']), pull_request: {} }
  const skippedPr = await exit({ issues: [pr], comments: { 1: [comment(100, 'bob', 2, '/unsure tag:adhd')] }, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(skippedPr.pinned.run, { changed: false, processed: [], skipped: [] })
  assert.deepEqual(skippedPr.pinned.github, [])
  untouched(skippedPr.pinned)
  // 对照：同样的东西不是 PR 就排队、处理那条评论（正文没入过库，所以对象不存在：回执里拒收）
  const notPr = await exit({ issues: [closed(1, body([tag('ADHD')]), ['annotation'])], comments: { 1: [comment(100, 'bob', 2, '/unsure tag:adhd')] }, triggerIssue: 1, triggerComment: 100 })
  assert.deepEqual(notPr.pinned.run, { changed: false, processed: [1], skipped: [] })
  assert.deepEqual(notPr.pinned.github.map((l) => l.op), ['comment'])
})

test('标签名、四句固定回话、拒收词条全表', () => {
  matchSnapshot(SNAP, '回话与标签', { LABELS, HOLD_TEXT: HOLD_TEXT(7), DEFERRED_TEXT, NO_PAYLOAD_TEXT, RETRY_TEXT, REJECT_TEXT })
  assert.equal(Object.keys(REJECT_TEXT).length, 24)
})

test('每种拒收各一例：代码、第几条、对象、原文；回执全文', () => {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  const now = new Date(T0)
  const actor = (id: number, tier: Actor['tier'] = 'contributor', type = 'User'): Actor => ({ id: `gh:${id}`, login: `u${id}`, tier, type, created_at: '2020-01-01T00:00:00Z' })
  const ctx = (existing: EvidenceAnnotation[] = [], over: Partial<IntakeContext> = {}): IntakeContext => ({ config, facets: vocab.facets, existing, now, source: { issue: 1, form: FORM_ID }, ...over })
  const form = (items: unknown[], work: unknown = W) => ({ form: FORM_ID, work_id: work, items })
  const seed = validateSubmission(form([tag('ADHD'), rowItem('o1', -0.42)]), actor(1), ctx()).accepted
  const many = (n: number, by: number, issueNo: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ ...seed[0]!, id: `a_x${i}`, by: { ...seed[0]!.by, id: `gh:${by}` }, source: { ...seed[0]!.source, issue: issueNo(i) } }))
  const rows20 = Array.from({ length: 20 }, (_, i) => ({ ...seed[1]!, id: `a_r${i}`, subject: `row:r${i}` }))
  const row = (over: Record<string, unknown>, ctxOver: Record<string, unknown> = {}) => ({ kind: 'row', op: 'add', payload: { kind: 'row', context: rowContext('o9', ctxOver), effect: { metric: 'smd', value: -0.4, ci_low: -0.7, ci_high: -0.1, n: 100, p_value: 0.004, higher_is_better: false }, direction: null, ...over } })
  const review = (op: string, subject: string | null, payload: Record<string, unknown> = { kind: 'review', reason: null }) => ({ kind: 'review', op, ...(subject ? { subject } : {}), payload })
  const cases: Array<[string, unknown, Actor, IntakeContext]> = [
    ['bots_not_allowed', form([tag('ADHD')]), actor(50, 'contributor', 'Bot'), ctx()],
    ['bad_form：不是这张表单', { form: 'other/1', work_id: W, items: [] }, actor(1), ctx()],
    ['bad_form：items 不是数组', { form: FORM_ID, work_id: W, items: {} }, actor(1), ctx()],
    ['work_unresolved：认不出', form([tag('ADHD')], 'isbn:9780000000000'), actor(1), ctx()],
    ['work_unresolved：文献库编号为零', form([tag('ADHD')], 'pmid:0'), actor(1), ctx()],
    ['work_unresolved：命令评的不是这条 issue 声明的那篇', form([tag('ADHD')]), actor(1), ctx([], { work_id: 'doi:10.1000/other' })],
    ['daily_limit：今天提过的 issue 到上限', form([tag('ADHD')]), actor(2), ctx(many(20, 2, (i) => 100 + i), { source: { issue: 999, form: FORM_ID } })],
    ['daily_limit：今天的断言到上限', form([tag('ADHD')]), actor(2), ctx(many(200, 2, () => 1))],
    ['daily_limit：加上这次超过上限', form([tag('A'), tag('B'), tag('C')]), actor(2), ctx(many(198, 2, (i) => 7 + (i % 4)), { source: { issue: 7, form: FORM_ID } })],
    ['issue_limit', form([tag('A'), tag('B')]), actor(1), ctx(many(59, 3, () => 1))],
    ['bad_item / op_invalid / insufficient_tier', form(['x', { kind: 'nonsense', op: 'add', subject: 's', payload: {} }, { kind: 'tag', op: 'endorse', payload: {} }, { kind: 'binding', op: 'add', subject: 'binding:adhd', payload: { kind: 'binding', topic: null } }, { kind: 'independence', op: 'set', subject: 'row:o1', payload: {} }, { kind: 'appraisal', op: 'add', payload: {} }]), actor(1), ctx(seed)],
    ['tag_invalid / subject_mismatch', form([{ kind: 'tag', op: 'add', payload: { tag: '   ' } }, { kind: 'tag', op: 'add', payload: { tag: 7 } }, { kind: 'tag', op: 'add', payload: { tag: 'x'.repeat(500) } }, { kind: 'tag', op: 'add', subject: 'tag:other', payload: { tag: 'ADHD' } }]), actor(1), ctx()],
    ['facet_unknown / facet_value_unknown / subject_mismatch', form([{ kind: 'facet', op: 'add', payload: {} }, { kind: 'facet', op: 'add', payload: { facet: 'colour', value: 'red' } }, { kind: 'facet', op: 'add', payload: { facet: 'design', value: 'nope' } }, { kind: 'facet', op: 'add', payload: { facet: 'design' } }, { kind: 'facet', op: 'add', subject: 'facet:other', payload: { facet: 'design', value: 'rct' } }]), actor(1), ctx()],
    ['row_invalid：各种', form([
      { kind: 'row', op: 'add', payload: {} }, row({}, { row_id: 'bad id!' }), { ...row({}), subject: 'row:other' }, row({ direction: 'sideways' }),
      row({ effect: { metric: 'smd', value: -0.4, ci_low: 0.1, ci_high: 0.7, n: 100, p_value: 0.004, higher_is_better: false } }), row({}, { outcome: '' }), row({}, { kind: 'nonsense' }), row({ effect: 'not an effect' }),
    ]), actor(1), ctx()],
    ['rows_per_work_limit', form([row({})]), actor(1), ctx(rows20)],
    ['review：subject_unknown / self_endorse / dispute_reason_too_short / row_endorse_needs_re_extraction / review_invalid', form([
      review('endorse', null), review('endorse', 'tag:nothing'), review('dispute', 'tag:adhd', { reason: 'too short' }), review('endorse', 'row:o1'),
      review('endorse', 'row:o1', { re_extraction: 'x' }), review('endorse', 'row:o1', { re_extraction: { direction: 'sideways' } }), review('endorse', 'row:o1', { re_extraction: { effect: { metric: 'smd', value: 1, ci_low: 2, ci_high: 3, n: 10, higher_is_better: false } } }),
    ]), actor(2), ctx(seed)],
    ['self_endorse', form([review('endorse', 'tag:ADHD')]), actor(1), ctx(seed)],
    ['编辑层：subject_mismatch / tag_invalid / binding_invalid / subject_unknown / independence_invalid / appraisal_invalid', form([
      { kind: 'binding', op: 'add', payload: { topic: null } }, { kind: 'binding', op: 'add', subject: 'binding:   ', payload: { topic: null } }, { kind: 'binding', op: 'add', subject: 'binding:adhd', payload: { topic: { id: 'not an id', display_name: 'x' } } },
      { kind: 'independence', op: 'set', payload: {} }, { kind: 'independence', op: 'set', subject: 'row:nothing', payload: {} }, { kind: 'independence', op: 'set', subject: 'row:o1', payload: { study_id: 's' } },
      { kind: 'appraisal', op: 'add', payload: { tool: 'rob2' } }, { kind: 'appraisal', op: 'add', subject: 'appraisal:other', payload: { tool: 'rob2', overall: 'low', source: 'somewhere' } },
    ]), actor(7, 'editor'), ctx(seed)],
  ]
  const out: Record<string, unknown> = {}
  const codes = new Set<string>()
  for (const [name, raw, by, context] of cases) {
    const r = validateSubmission(raw, by, context)
    for (const x of r.rejected) codes.add(x.code)
    out[name] = { accepted: r.accepted.length, held: r.held, duplicates: r.duplicates, rejected: r.rejected, ignored: r.ignored }
  }
  // 独立性只能设在结果行上：对象是一个已经提出的、但不是结果行的东西（这里是标签）⇒ 对象不存在，并且不带 detail
  //（带 detail 的那一支是「形如结果行、但没人提过」，见上面编辑层那一例的 row:nothing）
  const onTag = validateSubmission(form([{ kind: 'independence', op: 'set', subject: 'tag:adhd', payload: { study_id: 's', dependence_id: 'd', independence_verified: true } }]), actor(7, 'editor'), ctx(seed))
  assert.deepEqual([onTag.accepted, onTag.rejected.map((r) => [r.index, r.subject, r.code, 'detail' in r, r.text])], [[], [[0, 'tag:adhd', 'subject_unknown', false, `${REJECT_TEXT.subject_unknown.zh} / ${REJECT_TEXT.subject_unknown.en}`]]])
  const onRow = validateSubmission(form([{ kind: 'independence', op: 'set', subject: 'row:o1', payload: { study_id: 's', dependence_id: 'd', independence_verified: true } }]), actor(7, 'editor'), ctx(seed))
  assert.deepEqual([onRow.accepted.map((a) => a.subject), onRow.rejected], [['row:o1'], []])
  const mail = validateSubmission(form([tag('someone@example.org')]), actor(1, 'contributor'), ctx(seed))
  out['contains_email'] = { accepted: mail.accepted.length, rejected: mail.rejected }
  for (const x of mail.rejected) codes.add(x.code)
  // 二十四种拒收代码都走到了（指空了的命令那一种只有评论命令走得到）
  const empty = validateCommand({ cmd: 'reject', items: [9], reason: 'no' }, { submission: form([tag('ADHD')]), workId: W, comment: { id: 5, body: '/reject 9 no' } }, actor(7, 'editor'), ctx(seed))
  out['command_item_invalid'] = { accepted: empty.accepted.length, held: empty.held, duplicates: empty.duplicates, rejected: empty.rejected, ignored: empty.ignored }
  for (const x of empty.rejected) codes.add(x.code)
  assert.deepEqual([...codes].sort(), Object.keys(REJECT_TEXT).sort())
  matchSnapshot(SNAP, '拒收各一例', out)

  // 回执全文：有裁决表、拒收、剥掉的字段、幂等数、待定提示；与什么都没有时
  const r1 = validateSubmission(form([tag('ADHD'), tag('Sleep|pipe'), rowItem('o1', -0.42, { reviewed: true }), { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'rct', quote: 'q' } }, endorse('tag:nothing'), tag('ADHD')]), actor(1), ctx())
  const r2 = validateSubmission(form([endorse('tag:adhd'), reExtractItem('o1', -0.421), review('dispute', 'tag:sleep|pipe', { reason: 'line one\nline two is here' })]), actor(2), ctx(r1.accepted, { now: new Date(T0 + 1), source: { issue: 2, form: FORM_ID } }))
  const decisions = resolveAnnotations([...r1.accepted, ...r2.accepted], policyOf(config), { blocklist: [] })
  matchSnapshot(SNAP, '回执全文', {
    full: renderReceipt({ result: { ...r1, duplicates: 2 }, decisions, actorLogin: 'u1 @u2' }),
    second: renderReceipt({ result: r2, decisions, actorLogin: 'u2' }),
    nothing: renderReceipt({ result: { work_id: null, accepted: [], rejected: [], ignored: [], duplicates: 0, held: false }, decisions: [], actorLogin: 'u1' }),
  })
})
