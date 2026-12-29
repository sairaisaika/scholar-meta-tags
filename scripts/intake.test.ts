/**
 * 入库：正文解析、评论命令、层级、校验（纯函数）、GitHub 封装（假 fetch）、整条流程（假 GitHub / OpenAlex / git）。不出网。
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { EvidenceAnnotation } from 'scholar-meta'
import { createGitHub } from './lib/github.js'
import {
  FORM_ID, commandToItems, parseCommand, parseIssueBody, renderReceipt, tierFor, validateSubmission,
} from './lib/intake-core.js'
import type { Actor, IntakeContext } from './lib/intake-core.js'
import { loadConfig, loadVocab, monthFile, readJsonl, annotationId } from './lib/store.js'
import { FIXTURE_NOW, W, comment, fakeGit, fakeGitHub, fakeOpenAlex, issue, makeTempRepo, reExtractItem, renderIssueBody, rowItem, user } from './lib/test-fixtures.js'
import { runIntake } from './intake.js'
import { checkAnnotation } from './lib/check-data.js'

const root = makeTempRepo()
const config = loadConfig(root)
const vocab = loadVocab(root)
// 与夹具里假账号的注册时刻用同一个「现在」（写死的），账号年龄不随运行那天变
const now = FIXTURE_NOW
const actor = (id: number, tier: Actor['tier'] = 'contributor', ageDays = 400): Actor =>
  ({ id: `gh:${id}`, login: `u${id}`, tier, type: 'User', created_at: new Date(now.getTime() - ageDays * 86_400_000).toISOString() })
const ctx = (existing: EvidenceAnnotation[] = [], issueNo = 1, over: Partial<IntakeContext> = {}): IntakeContext =>
  ({ config, facets: vocab.facets, existing, now, source: { issue: issueNo, form: FORM_ID }, ...over })
const payload = (items: unknown[], work = W) => ({ form: FORM_ID, work_id: work, items })

// @spec SMT-INTAKE-001
test('正文解析：表单渲染格式下的 json 块；没有 ⇒ no_payload；坏 JSON ⇒ bad_json', () => {
  const p = payload([{ kind: 'tag', op: 'add', subject: 'tag:adhd', payload: { kind: 'tag', tag: 'ADHD' } }])
  const r = parseIssueBody(renderIssueBody(p))
  assert.ok(r.ok)
  assert.deepEqual(r.raw, p)
  assert.deepEqual(parseIssueBody('hello'), { ok: false, code: 'no_payload' })
  assert.deepEqual(parseIssueBody('### 机器读的部分（请勿手改）\n\n```json\n{oops\n```'), { ok: false, code: 'bad_json' })
  // 没有标题也认带 "form" 的 json 块；CRLF 也行
  const loose = parseIssueBody('```json\r\n{"form":"annotate/1","work_id":"x","items":[]}\r\n```')
  assert.ok(loose.ok && (loose.raw as { form: string }).form === FORM_ID)
})

// @spec SMT-INTAKE-002
test('评论命令：/agree /disagree /unsure /accept /reject /bind /approve；非命令忽略', () => {
  assert.deepEqual(parseCommand('/agree tag:ADHD'), { cmd: 'agree', subject: 'tag:ADHD' })
  assert.deepEqual(parseCommand('  /disagree facet:design Methods says open label, not randomised'), { cmd: 'disagree', subject: 'facet:design', reason: 'Methods says open label, not randomised' })
  assert.deepEqual(parseCommand('/unsure row:o1'), { cmd: 'unsure', subject: 'row:o1' })
  assert.deepEqual(parseCommand('/accept all'), { cmd: 'accept', items: 'all' })
  assert.deepEqual(parseCommand('/accept 1,3'), { cmd: 'accept', items: [1, 3] })
  assert.deepEqual(parseCommand('/reject #2 wrong table'), { cmd: 'reject', items: [2], reason: 'wrong table' })
  assert.deepEqual(parseCommand('/bind ADHD openalex:T10537 Attention Deficit Hyperactivity Disorder'), { cmd: 'bind', tag_key: 'adhd', topic: { id: 'openalex:T10537', display_name: 'Attention Deficit Hyperactivity Disorder' } })
  assert.deepEqual(parseCommand('/bind adhd none'), { cmd: 'bind', tag_key: 'adhd', topic: null })
  assert.equal(parseCommand('/bind adhd not-a-topic'), null)
  assert.deepEqual(parseCommand('/approve'), { cmd: 'approve' })
  assert.equal(parseCommand('thanks!'), null)
  assert.equal(parseCommand('/unknown x'), null)
  const sub = { form: FORM_ID, work_id: W, items: [{ kind: 'tag', op: 'add', subject: 'tag:adhd', payload: {} }, { kind: 'row', op: 'add', subject: 'row:o1', payload: {} }] }
  const subjectOf = (it: unknown) => (it as { subject: string }).subject
  const acc = commandToItems({ cmd: 'accept', items: 'all' }, sub, subjectOf)
  assert.deepEqual([acc.items.map((i) => [i.item.op, i.item.subject, i.form]), acc.problems], [[['endorse', 'tag:adhd', 1], ['endorse', 'row:o1', 2]], []])
  const rej = commandToItems({ cmd: 'reject', items: [2], reason: 'no' }, sub, subjectOf)
  assert.deepEqual(rej.items.map((i) => [i.item.op, i.item.subject, i.item.payload]), [['dispute', 'row:o1', { kind: 'review', reason: 'no' }]])
  const none = commandToItems({ cmd: 'accept', items: [9] }, sub, subjectOf)
  assert.deepEqual([none.items, none.problems.map((p) => p.form)], [[], [null]])
})

// @spec SMT-INTAKE-003
test('层级：admin / maintain → maintainer，write → editor，其余 contributor；roles.json 只能升', () => {
  assert.equal(tierFor('admin', {}, 'gh:1'), 'maintainer')
  assert.equal(tierFor('maintain', {}, 'gh:1'), 'maintainer')
  assert.equal(tierFor('write', {}, 'gh:1'), 'editor')
  assert.equal(tierFor('triage', {}, 'gh:1'), 'contributor')
  assert.equal(tierFor('none', {}, 'gh:1'), 'contributor')
  assert.equal(tierFor('none', { 'gh:1': 'editor' }, 'gh:1'), 'editor')
  assert.equal(tierFor('admin', { 'gh:1': 'editor' }, 'gh:1'), 'maintainer')
})

// @spec SMT-INTAKE-005
test('校验：标签归一；分面词表；作品键认不出；机器人；坏形状', () => {
  const ok = validateSubmission(payload([
    { kind: 'tag', op: 'add', subject: 'tag:ADHD', payload: { kind: 'tag', tag: ' #ADHD ' } },
    { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'rct', locator: 'Methods', quote: 'randomly assigned' } },
    { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'design', value: 'rct-ish' } },
    { kind: 'facet', op: 'add', payload: { kind: 'facet', facet: 'colour', value: 'red' } },
    { kind: 'tag', op: 'add', payload: { kind: 'tag', tag: '   ' } },
    { kind: 'tag', op: 'endorse', payload: { kind: 'tag', tag: 'x' } },
    'nope',
  ]), actor(1), ctx())
  assert.equal(ok.work_id, W)
  assert.equal(ok.accepted.length, 2)
  assert.equal(ok.accepted[0]!.subject, 'tag:adhd')
  assert.deepEqual(ok.accepted[0]!.payload, { kind: 'tag', tag: '#ADHD' })
  assert.deepEqual(ok.accepted[0]!.by, { kind: 'person', id: 'gh:1', tier: 'contributor' })
  assert.deepEqual(ok.accepted[0]!.source, { issue: 1, comment: null, form: FORM_ID })
  assert.match(ok.accepted[0]!.id, /^a_[0-9a-f]{20}$/)
  assert.deepEqual(ok.ignored, [{ index: 1, subject: 'facet:design', field: 'quote' }])
  assert.deepEqual(ok.rejected.map((r) => r.code), ['facet_value_unknown', 'facet_unknown', 'tag_invalid', 'op_invalid', 'bad_item'])
  assert.deepEqual(validateSubmission(payload([], 'https://example.org/paper'), actor(1), ctx()).rejected.map((r) => r.code), ['work_unresolved'])
  assert.deepEqual(validateSubmission(payload([], 'A title of a paper'), actor(1), ctx()).rejected.map((r) => r.code), ['work_unresolved'])
  assert.deepEqual(validateSubmission(payload([]), { ...actor(1), type: 'Bot' }, ctx()).rejected.map((r) => r.code), ['bots_not_allowed'])
  assert.deepEqual(validateSubmission({ form: 'other/1' }, actor(1), ctx()).rejected.map((r) => r.code), ['bad_form'])
  // 同一 DOI 的不同写法 ⇒ 同一作品键
  assert.equal(validateSubmission(payload([], 'https://doi.org/10.1016/J.JAD.2020.01.001'), actor(1), ctx()).work_id, W)
  assert.equal(validateSubmission(payload([], 'https://openalex.org/W3001234567'), actor(1), ctx()).work_id, 'openalex:W3001234567')
})

// @spec SMT-INTAKE-006
test('校验：结果行走引擎验形；贡献者的 reviewed / independence_verified / dependence_id 剥掉并记 field_ignored；坏区间拒并回人话', () => {
  const r = validateSubmission(payload([
    rowItem('o1', -0.42, { reviewed: true, independence_verified: true, dependence_id: 'nct:1', study_id: 'nct:1' }),
    { kind: 'row', op: 'add', subject: 'row:o2', payload: { kind: 'row', context: { ...rowItem('o2', 0).payload.context }, effect: { metric: 'smd', value: 0.2, ci_low: 0.5, ci_high: 0.9, n: 10, p_value: null, higher_is_better: false }, direction: null } },
    { kind: 'row', op: 'add', subject: 'row:o3', payload: { kind: 'row', context: { row_id: 'o3', outcome: 'x' }, effect: null, direction: 'favours' } },
    { kind: 'row', op: 'add', subject: 'row:bad id', payload: { kind: 'row', context: { row_id: 'bad id' }, effect: null, direction: null } },
    { kind: 'row', op: 'add', subject: 'row:o1', payload: { kind: 'row', context: rowItem('o5', 0).payload.context, effect: null, direction: null } },
  ]), actor(1), ctx())
  assert.equal(r.accepted.length, 1)
  const row = r.accepted[0]!.payload as Extract<EvidenceAnnotation['payload'], { kind: 'row' }>
  assert.deepEqual(Object.keys(row.context).sort(), ['analysis', 'comparison', 'kind', 'locator', 'outcome', 'population', 'row_id', 'study_id', 'timepoint', 'unit'])
  assert.equal(row.context.study_id, 'nct:1')
  assert.deepEqual(r.ignored.map((i) => i.field).sort(), ['context.dependence_id', 'context.independence_verified', 'context.reviewed'])
  assert.deepEqual(r.rejected.map((x) => x.code), ['row_invalid', 'row_invalid', 'row_invalid', 'subject_mismatch'])
  assert.match(r.rejected[0]!.text, /区间/) // ci_excludes_estimate 的人话
  assert.match(r.rejected[1]!.text, /语境不全/)
  // 字符串数字按引擎归一后存成数字
  const s = validateSubmission(payload([{ kind: 'row', op: 'add', subject: 'row:o9', payload: { kind: 'row', context: rowItem('o9', 0).payload.context, effect: { metric: 'smd', value: '-0.42', ci_low: '-0.7', ci_high: '-0.1', n: '100', p_value: null, higher_is_better: false }, direction: null } }]), actor(1), ctx())
  assert.deepEqual((s.accepted[0]!.payload as { effect: unknown }).effect, { metric: 'smd', value: -0.42, ci_low: -0.7, ci_high: -0.1, n: 100, p_value: null, higher_is_better: false })
})

// @spec SMT-INTAKE-007
test('校验：评议要有对象；自己不能认可自己；不认可要 ≥ 10 字理由；贡献者认可行要带复录；编辑不用', () => {
  const base = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }, rowItem('o1', -0.42)]), actor(1), ctx())
  const existing = base.accepted
  const r = validateSubmission(payload([
    { kind: 'review', op: 'endorse', subject: 'tag:ADHD', payload: { kind: 'review', reason: null } },
    { kind: 'review', op: 'endorse', subject: 'tag:nothing', payload: { kind: 'review', reason: null } },
    { kind: 'review', op: 'dispute', subject: 'tag:adhd', payload: { kind: 'review', reason: 'short' } },
    { kind: 'review', op: 'endorse', subject: 'row:o1', payload: { kind: 'review', reason: null } },
    reExtractItem('o1', -0.42),
    { kind: 'review', op: 'unsure', subject: 'row:o1', payload: { kind: 'review', reason: null } },
  ]), actor(2), ctx(existing, 2))
  assert.deepEqual(r.rejected.map((x) => x.code), ['subject_unknown', 'dispute_reason_too_short', 'row_endorse_needs_re_extraction'])
  assert.equal(r.accepted.length, 3)
  assert.equal(r.accepted[0]!.subject, 'tag:adhd')
  assert.deepEqual(r.accepted[1]!.payload, { kind: 'review', reason: null, re_extraction: { effect: { metric: 'smd', value: -0.42, ci_low: -0.72, ci_high: -0.12, n: 212, p_value: 0.004, higher_is_better: false }, direction: null }, peeked: false })
  const self = validateSubmission(payload([{ kind: 'review', op: 'endorse', subject: 'tag:adhd', payload: { kind: 'review', reason: null } }]), actor(1), ctx(existing, 3))
  assert.deepEqual(self.rejected.map((x) => x.code), ['self_endorse'])
  const ed = validateSubmission(payload([{ kind: 'review', op: 'endorse', subject: 'row:o1', payload: { kind: 'review', reason: null } }]), actor(9, 'editor'), ctx(existing, 4))
  assert.equal(ed.accepted.length, 1)
  // 同一人在同一对象上的上一条进 supersedes
  const again = validateSubmission(payload([{ kind: 'review', op: 'dispute', subject: 'tag:adhd', payload: { kind: 'review', reason: 'changed my mind, not about ADHD' } }]), actor(2), ctx([...existing, ...r.accepted], 5))
  assert.equal(again.accepted[0]!.supersedes, r.accepted[0]!.id)
})

// @spec SMT-INTAKE-004
test('校验：绑定 / 独立性 / 偏倚评估只收编辑及以上；形状不对拒', () => {
  const row = validateSubmission(payload([rowItem('o1', -0.42)]), actor(1), ctx()).accepted
  const items = [
    { kind: 'binding', op: 'add', subject: 'binding:ADHD', payload: { kind: 'binding', topic: { id: 'openalex:T10537', display_name: 'ADHD' } } },
    { kind: 'independence', op: 'set', subject: 'row:o1', payload: { kind: 'independence', study_id: 'nct:1', dependence_id: 'nct:1', independence_verified: true, note: null } },
    { kind: 'appraisal', op: 'add', payload: { kind: 'appraisal', tool: 'rob2', overall: 'low', source: 'Cochrane review 2021' } },
  ]
  const low = validateSubmission(payload(items), actor(1), ctx(row))
  assert.deepEqual(low.rejected.map((x) => x.code), ['insufficient_tier', 'insufficient_tier', 'insufficient_tier'])
  const ed = validateSubmission(payload(items), actor(9, 'editor'), ctx(row))
  assert.deepEqual(ed.accepted.map((a) => a.subject), ['binding:adhd', 'row:o1', 'appraisal:rob2'])
  const bad = validateSubmission(payload([
    { kind: 'binding', op: 'add', subject: 'binding:adhd', payload: { kind: 'binding', topic: { id: 'T10537', display_name: 'ADHD' } } },
    { kind: 'independence', op: 'set', subject: 'row:none', payload: { kind: 'independence', study_id: 'x', dependence_id: 'x', independence_verified: true, note: null } },
    { kind: 'appraisal', op: 'add', payload: { kind: 'appraisal', tool: 'rob9', overall: 'low', source: 'x' } },
  ]), actor(9, 'editor'), ctx(row))
  assert.deepEqual(bad.rejected.map((x) => x.code), ['binding_invalid', 'subject_unknown', 'appraisal_invalid'])
})

// @spec SMT-INTAKE-009
test('防滥用：账号太新 ⇒ held；日上限；单 issue 上限；单篇行上限；幂等（同 id 不重收）', () => {
  const young = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(1, 'contributor', 2), ctx())
  assert.equal(young.held, true)
  assert.equal(young.accepted.length, 1) // 搁置由调用方决定写不写
  assert.equal(validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(9, 'editor', 2), ctx()).held, false)
  const today = now.toISOString()
  const many: EvidenceAnnotation[] = Array.from({ length: config.abuse.daily_issue_limit }, (_, i) => ({
    id: `a_${String(i).padStart(20, '0')}`, at: today, work_id: `doi:10.1/${i}`, kind: 'tag', op: 'add', subject: 'tag:x', by: { kind: 'person', id: 'gh:1', tier: 'contributor' },
    payload: { kind: 'tag', tag: 'x' }, note: null, source: { issue: 100 + i, form: FORM_ID }, supersedes: null,
  }))
  assert.deepEqual(validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(1), ctx(many, 999)).rejected.map((x) => x.code), ['daily_limit'])
  const tooMany = validateSubmission(payload(Array.from({ length: config.abuse.max_assertions_per_issue + 2 }, (_, i) => ({ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: `t${i}` } }))), actor(1), ctx())
  assert.equal(tooMany.accepted.length, config.abuse.max_assertions_per_issue)
  assert.deepEqual([...new Set(tooMany.rejected.map((x) => x.code))], ['issue_limit'])
  const rows = validateSubmission(payload(Array.from({ length: config.abuse.max_rows_per_work + 1 }, (_, i) => rowItem(`r${i}`, -0.1))), actor(1), ctx())
  assert.equal(rows.accepted.length, config.abuse.max_rows_per_work)
  assert.deepEqual(rows.rejected.map((x) => x.code), ['rows_per_work_limit'])
  const first = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(1), ctx())
  const rerun = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(1), ctx(first.accepted))
  assert.equal(rerun.accepted.length, 0)
  assert.equal(rerun.duplicates, 1)
  assert.equal(annotationId(first.accepted[0]!), first.accepted[0]!.id)
})

// @spec SMT-INTAKE-012, SMT-INTAKE-006
test('回执：表 + 拒收 + 剥掉的字段 + 待定提示（中英）', () => {
  const r = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }, rowItem('o1', -0.42, { reviewed: true }), { kind: 'tag', op: 'add', payload: { kind: 'tag', tag: '' } }]), actor(1), ctx())
  const text = renderReceipt({ result: r, decisions: [], actorLogin: 'u1' })
  assert.match(text, /@u1 入库完成/)
  assert.match(text, /收 \*\*2\*\* 条，拒 \*\*1\*\* 条/)
  assert.match(text, /field_ignored/)
  assert.match(text, /context\.reviewed/)
  assert.match(text, /待定/)
  assert.match(text, /pending/)
  assert.match(text, /导出将在下一次构建更新/)
})

test('GitHub 封装：分页跟 Link；权限 404 ⇒ none；评论 / 标签 / 关闭走对的路径', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  const f: typeof fetch = async (input, init) => {
    const url = String(input)
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } })
    if (url.includes('/issues?') && !url.includes('page=2')) return json([{ number: 1, labels: [], pull_request: {} }, { number: 2, labels: [] }], 200, { link: '<https://api.github.com/repos/o/r/issues?page=2>; rel="next"' })
    if (url.includes('page=2')) return json([{ number: 3, labels: [] }])
    if (url.includes('/collaborators/nobody/permission')) return new Response('not found', { status: 404 })
    if (url.includes('/collaborators/ed/permission')) return json({ permission: 'write', role_name: 'write' })
    if (url.includes('/users/ghost')) return new Response('', { status: 404 })
    if (url.includes('/users/ed')) return json({ id: 9, login: 'ed', type: 'User', created_at: '2020-01-01T00:00:00Z', email: 'should-not-be-read' })
    if (url.endsWith('/comments') && init?.method === 'POST') return json({ id: 55 })
    if (url.includes('/labels/held') && init?.method === 'DELETE') return new Response('', { status: 404 })
    return json({})
  }
  const gh = createGitHub({ token: 't', repo: 'o/r', fetch: f })
  const issues = await gh.listIssues({ labels: 'annotation' })
  assert.deepEqual(issues.map((i) => i.number), [2, 3])
  assert.equal(await gh.getPermission('nobody'), 'none')
  assert.equal(await gh.getPermission('ed'), 'write')
  assert.equal(await gh.getUser('ghost'), null)
  assert.deepEqual(await gh.getUser('ed'), { id: 9, login: 'ed', type: 'User', created_at: '2020-01-01T00:00:00Z' })
  assert.equal(await gh.comment(2, 'hi'), 55)
  await gh.addLabels(2, ['ingested'])
  await gh.removeLabel(2, 'held')
  await gh.close(2, 'completed')
  assert.ok(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/2') && JSON.stringify(c.body) === JSON.stringify({ state: 'closed', state_reason: 'completed' })))
  assert.ok(calls.every((c) => c.url.startsWith('https://api.github.com/')))
  assert.throws(() => createGitHub({ token: 't', repo: 'bad' }))
})

// @spec SMT-INTAKE-010, SMT-INTAKE-012
test('整条流程：扫 issue → 校验 → 名片 → 追加 JSONL → 提交推送 → 回评 → 关闭；held / deferred / retry；评论命令', async () => {
  const repo = makeTempRepo()
  const users = [user(1, 'alice'), user(2, 'bob'), user(3, 'carol', 'none', 1), user(9, 'ed', 'write'), user(11, 'root', 'admin')]
  const body1 = renderIssueBody(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }, rowItem('o1', -0.42, { reviewed: true })]))
  const body2 = renderIssueBody(payload([{ kind: 'review', op: 'endorse', subject: 'tag:adhd', payload: { kind: 'review', reason: null } }, reExtractItem('o1', -0.421)]))
  const body3 = renderIssueBody(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'Sleep' } }]))
  const fake = fakeGitHub({
    issues: [issue(1, 'alice', 1, body1), issue(2, 'bob', 2, body2), issue(3, 'carol', 3, body3), issue(4, 'bob', 2, 'no payload here'), issue(5, 'alice', 1, body1, ['other'])],
    comments: { 1: [comment(100, 'bob', 2, '/disagree tag:adhd this paper is about insomnia, not ADHD'), comment(101, 'alice', 1, '/agree tag:adhd'), comment(102, 'bob', 2, 'just chatting')] },
    users,
  })
  const git = fakeGit()
  const run = await runIntake({ root: repo, github: fake.gh, openalex: fakeOpenAlex('found'), git: git.git, now: () => now, log: () => {}, sleep: async () => {} })
  assert.deepEqual(run.processed, [1, 2])
  assert.deepEqual(run.skipped, [{ issue: 3, reason: 'held' }, { issue: 4, reason: 'no_payload' }])
  assert.equal(run.changed, true)
  // 写入：当月片、名片（摘要为空）、登录名快照
  const file = join(repo, 'data', 'assertions', monthFile(now).rel)
  const rows = readJsonl<EvidenceAnnotation>(file).rows.map((r) => r.value)
  assert.deepEqual(rows.map((a) => [a.subject, a.op, a.by.id]), [['tag:adhd', 'add', 'gh:1'], ['row:o1', 'add', 'gh:1'], ['tag:adhd', 'dispute', 'gh:2'], ['tag:adhd', 'endorse', 'gh:2'], ['row:o1', 'endorse', 'gh:2']])
  assert.equal(rows[2]!.source.comment, 100)
  assert.equal(rows[2]!.source.form, 'command/1')
  assert.ok(rows[3]!.at > rows[2]!.at) // 表单后的评论命令时间更晚（同一人最新立场 ⇒ 认可）
  const worksDir = join(repo, 'data', 'works')
  const snap = readJsonl<{ work_id: string; aliases: string[]; card: { abstract: unknown } }>(join(worksDir, `${(await import('./lib/store.js')).workShard(W)}.jsonl`)).rows[0]!.value
  assert.equal(snap.work_id, W)
  assert.equal(snap.card.abstract, null)
  assert.deepEqual(snap.aliases, ['openalex:W3001234567', 'pmid:31900000'])
  assert.deepEqual(readJsonl<{ login: string }>(join(repo, 'data', 'actors.jsonl')).rows.map((r) => r.value.login), ['alice', 'bob'])
  assert.ok(!readFileSync(join(repo, 'data', 'actors.jsonl'), 'utf8').includes('@'))
  // git：add → diff → commit → pull --rebase → push，每条 issue 一次
  const commits = git.calls.filter((c) => c[0] === 'commit').map((c) => c.at(-1))
  assert.deepEqual(commits, ['ingest: issue #1', 'ingest: issue #2'])
  assert.ok(git.calls.some((c) => c[0] === 'pull' && c.includes('--rebase')))
  // 回评与标签：#1 ingested + completed，#2 ingested，#3 held，#4 rejected + not_planned
  const ops = (n: number) => fake.log.filter((l) => l.issue === n).map((l) => `${l.op}:${Array.isArray(l.args) ? l.args.join(',') : typeof l.args === 'string' && l.op !== 'comment' ? l.args : ''}`)
  assert.deepEqual(ops(1), ['comment:', 'addLabels:ingested', 'close:completed'])
  assert.deepEqual(ops(3), ['comment:', 'addLabels:held'])
  assert.deepEqual(ops(4), ['comment:', 'addLabels:rejected', 'close:not_planned'])
  const receipt1 = fake.log.find((l) => l.op === 'comment' && l.issue === 1)!.args as string
  assert.match(receipt1, /tag:adhd/)
  assert.match(receipt1, /context\.reviewed/)
  assert.match(receipt1, /自己提出的/) // alice /agree 自己的标签 ⇒ self_endorse
  const receipt2 = fake.log.find((l) => l.op === 'comment' && l.issue === 2)!.args as string
  assert.match(receipt2, /两人独立一致|double/) // 盲复录一致 ⇒ double
  // 第二次运行：全部幂等，没有新东西
  const again = await runIntake({ root: repo, github: fake.gh, openalex: fakeOpenAlex('found'), git: git.git, now: () => new Date(now.getTime() + 60_000), log: () => {}, sleep: async () => {} })
  assert.equal(again.changed, false)
  assert.equal(readJsonl(file).rows.length, 5)
  // held 的 issue 被维护者 /approve 后放行
  fake.issues.find((i) => i.number === 3)!.labels.push({ name: 'held' })
  const held = fakeGitHub({ issues: [fake.issues.find((i) => i.number === 3)!], comments: { 3: [comment(300, 'root', 11, '/approve')] }, users })
  const released = await runIntake({ root: repo, github: held.gh, openalex: fakeOpenAlex('found'), git: git.git, now: () => now, log: () => {}, sleep: async () => {} })
  assert.deepEqual(released.processed, [3])
  assert.ok(held.log.some((l) => l.op === 'removeLabel' && l.args === 'held'))
  assert.equal(readJsonl(file).rows.length, 6)
})

// @spec SMT-INTAKE-011
test('整条流程：OpenAlex 没问成 ⇒ deferred 保持 open、不写；not_found ⇒ 照收、名片为 null；推送失败 ⇒ retry', async () => {
  const body = renderIssueBody(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }], 'doi:10.9999/unknown'), 'doi:10.9999/unknown')
  const users = [user(1, 'alice')]
  const repo = makeTempRepo()
  const deferred = fakeGitHub({ issues: [issue(1, 'alice', 1, body)], users })
  const d = await runIntake({ root: repo, github: deferred.gh, openalex: fakeOpenAlex('error'), git: null, now: () => now, log: () => {} })
  assert.deepEqual(d.skipped, [{ issue: 1, reason: 'deferred' }])
  assert.ok(deferred.log.some((l) => l.op === 'addLabels' && (l.args as string[]).includes('deferred')))
  assert.ok(!existsSync(join(repo, 'data', 'assertions', monthFile(now).rel)))
  const notFound = fakeGitHub({ issues: [issue(1, 'alice', 1, body)], users })
  const nf = await runIntake({ root: repo, github: notFound.gh, openalex: fakeOpenAlex('not_found'), git: null, now: () => now, log: () => {} })
  assert.deepEqual(nf.processed, [1])
  const snaps = readJsonl<{ card: unknown }>(join(repo, 'data', 'works', `${(await import('./lib/store.js')).workShard('doi:10.9999/unknown')}.jsonl`)).rows
  assert.equal(snaps[0]!.value.card, null)
  const repo2 = makeTempRepo()
  const retry = fakeGitHub({ issues: [issue(1, 'alice', 1, body)], users })
  const git = fakeGit(99)
  const r = await runIntake({ root: repo2, github: retry.gh, openalex: fakeOpenAlex('found'), git: git.git, now: () => now, log: () => {}, sleep: async () => {} })
  assert.deepEqual(r.skipped, [{ issue: 1, reason: 'retry' }])
  assert.equal(r.changed, false)
  assert.equal(git.calls.filter((c) => c[0] === 'push').length, 4) // 1 + 3 次重试
  assert.ok(retry.log.some((l) => l.op === 'addLabels' && (l.args as string[]).includes('retry')))
})

// @spec SMT-INTAKE-011
test('整条流程：OpenAlex 没问成 ⇒ issue 仍然开着，没有任何关闭操作；下一轮还没问成 ⇒ 不重复回话、仍然开着', async () => {
  const body = renderIssueBody(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }], 'doi:10.9999/unknown'), 'doi:10.9999/unknown')
  const repo = makeTempRepo()
  const gh = fakeGitHub({ issues: [issue(1, 'alice', 1, body)], users: [user(1, 'alice')] })
  const round = () => runIntake({ root: repo, github: gh.gh, openalex: fakeOpenAlex('error'), git: null, now: () => now, log: () => {} })
  assert.deepEqual((await round()).skipped, [{ issue: 1, reason: 'deferred' }])
  assert.deepEqual(gh.log.map((l) => l.op), ['comment', 'addLabels']) // 只回了一句话、贴了「推迟」的标签
  assert.ok(!gh.log.some((l) => l.op === 'close'))
  assert.equal(gh.issues[0]!.state, 'open')
  const after = gh.log.length
  assert.deepEqual((await round()).skipped, [{ issue: 1, reason: 'deferred' }])
  assert.deepEqual(gh.log.slice(after).map((l) => l.op), []) // 第二轮什么都不再做
  assert.equal(gh.issues[0]!.state, 'open')
  assert.ok(!existsSync(join(repo, 'data', 'assertions', monthFile(now).rel)))
})

// @spec SMT-INTAKE-007
test('校验：不认可的理由正好十个字收下、九个字拒收；首尾空白不算字数；汉字一个算一个', () => {
  const existing = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]), actor(1), ctx()).accepted
  const dispute = (reason: string) => validateSubmission(payload([{ kind: 'review', op: 'dispute', subject: 'tag:adhd', payload: { kind: 'review', reason } }]), actor(2), ctx(existing, 2))
  const verdict = (reason: string) => { const r = dispute(reason); return [r.accepted.length, r.rejected.map((x) => x.code)] }
  assert.deepEqual(verdict('123456789'), [0, ['dispute_reason_too_short']])
  assert.deepEqual(verdict('1234567890'), [1, []])
  assert.deepEqual(verdict('  123456789   '), [0, ['dispute_reason_too_short']])
  assert.deepEqual(verdict('这篇论文讲的不是它'), [0, ['dispute_reason_too_short']]) // 九个汉字
  assert.deepEqual(verdict('这篇论文讲的不是这个'), [1, []]) // 十个汉字
})

// @spec SMT-INTAKE-008
test('按组投票：对模型建议的认可 / 不认可 / 不确定照常收下（账本里有模型的提出）；只来自名片关键词的标签要由人提出', () => {
  // 账本里只有一条模型层的提出（打标签器的建议）
  const proposed = validateSubmission(payload([{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'Methylphenidate' } }]), actor(1), ctx()).accepted[0]!
  const model = { ...proposed, by: { kind: 'model', id: 'smt-vocabulary', model_version: 'r1' } } as unknown as EvidenceAnnotation
  const r = validateSubmission(payload([
    { kind: 'review', op: 'endorse', subject: 'tag:methylphenidate', payload: { kind: 'review', reason: null } },
    { kind: 'review', op: 'unsure', subject: 'tag:methylphenidate', payload: { kind: 'review', reason: null } },
    { kind: 'review', op: 'dispute', subject: 'tag:methylphenidate', payload: { kind: 'review', reason: 'only the comparator arm, not the intervention' } },
    // 名片关键词带来的建议账本里没有：直接评议会被拒；页面让人用「认可并提出」走提出这条路
    { kind: 'review', op: 'endorse', subject: 'tag:working memory', payload: { kind: 'review', reason: null } },
    { kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'Working memory' } },
  ]), actor(5), ctx([model], 7))
  assert.deepEqual(r.rejected.map((x) => x.code), ['subject_unknown'])
  assert.deepEqual(r.accepted.map((a) => [a.op, a.subject]), [['endorse', 'tag:methylphenidate'], ['unsure', 'tag:methylphenidate'], ['dispute', 'tag:methylphenidate'], ['add', 'tag:working memory']])
})

// @spec SMT-INTAKE-013
test('入库收下的作品键都过结构闸：编号为零的文献库编号不收；别的写法收下之后结构闸不报', () => {
  const item = [{ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: 'ADHD' } }]
  // 引擎把这几种写法都归一成 pmid:0；结构闸不认这个键，所以入库这一步就不收
  // 外部索引编号同样：零与带前导零的不收（同一篇不能有两种键）
  for (const raw of ['0', 'pmid:0', 'pmid:00', 'PMID: 0', 'https://pubmed.ncbi.nlm.nih.gov/0/', 'openalex:W0', 'openalex:W007', 'https://openalex.org/W007']) {
    const r = validateSubmission(payload(item, raw), actor(1), ctx())
    assert.deepEqual([r.work_id, r.accepted.length, r.rejected.map((x) => x.code)], [null, 0, ['work_unresolved']], raw)
  }
  // 一组写法各异的输入：凡是收下的，断言交给结构闸都不报作品键
  const inputs = [
    W, 'DOI:10.1177/ABC', 'https://doi.org/10.1000/(sici)1097-4679(199911)55:11<1401::aid-jclp8>3.0.co;2-x', '10.1000/a b', `10.1000/${'x'.repeat(280)}`,
    'openalex:w4411385005', 'W4411385005', 'https://openalex.org/W1', 'openalex:W1',
    'pmid:007', 'pmid:40524599', '40524599', 'https://pubmed.ncbi.nlm.nih.gov/40524599/', 'pmid:999999999', 'pmid:1234567890',
    'isbn:12345', 'not a work', '', 'pmid:abc', 'onsite:42',
  ]
  let accepted = 0
  for (const raw of inputs) {
    const r = validateSubmission(payload(item, raw), actor(1), ctx())
    if (r.accepted.length === 0) { assert.deepEqual(r.rejected.map((x) => x.code), ['work_unresolved'], raw); continue }
    accepted++
    for (const a of r.accepted) assert.deepEqual(checkAnnotation(a, 'ledger').filter((p) => /work_id/.test(p.what)), [], `${raw} → ${a.work_id}`)
  }
  assert.ok(accepted >= 8, `收下的写法太少（${accepted}），这条测试就没在比什么`)
})
