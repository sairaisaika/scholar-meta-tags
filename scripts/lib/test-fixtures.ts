/**
 * 测试夹具：临时仓根（拷贝真实的 config/ 与 vocab/，空的 data/）、issue 正文渲染、假 GitHub / OpenAlex / git。全部不出网。
 * 文件后半是字节级特征测试用的：冻结夹具仓（config/ 与 vocab/ 写死，不随真实仓变）、快照比对、目录哈希。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { EVIDENCE_STUDY_DESIGNS } from 'scholar-meta'
import type { EvidenceAnnotation, EvidenceWorkCard } from 'scholar-meta'
import type { GhComment, GhIssue, GhUser, GitHub, Permission } from './github.js'
import type { OpenAlex } from './openalex.js'
import { FORM_ID, validateSubmission } from './intake-core.js'
import type { Actor } from './intake-core.js'
import { REPO_ROOT, annotationId, appendAssertions, appendJsonl, appendWork, loadConfig, loadVocab } from './store.js'
import { runImport } from '../import.js'

export function makeTempRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'smt-test-'))
  cpSync(join(REPO_ROOT, 'config'), join(root, 'config'), { recursive: true })
  cpSync(join(REPO_ROOT, 'vocab'), join(root, 'vocab'), { recursive: true })
  mkdirSync(join(root, 'data', 'assertions'), { recursive: true })
  mkdirSync(join(root, 'data', 'works'), { recursive: true })
  writeFileSync(join(root, 'data', 'actors.jsonl'), '')
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), '# 抹名记录\n\n')
  writeFileSync(join(root, 'data', 'sample.json'), JSON.stringify({ generated_at: null, topics: [] }))
  return root
}

/** GitHub issue 表单渲染后的正文 */
export function renderIssueBody(payload: unknown, work = 'doi:10.1016/j.jad.2020.01.001', summary = 'ADHD · RCT（Abstract-Methods）'): string {
  return [
    '### 论文 / Work', '', work, '',
    '### 我说了什么（人话，给审阅者看）/ What I\'m saying (plain words)', '', summary, '',
    '### 机器读的部分（请勿手改）/ Machine-readable part (do not edit)', '', '```json', JSON.stringify(payload), '```', '',
    '### 确认 / Confirm', '', '- [x] 我读过这篇论文的相关部分；数字来自原文并写了出处 / I read the relevant parts', '- [x] 我同意以 CC0 1.0 释出这些标注事实 / I release these annotation facts under CC0 1.0', '',
  ].join('\n')
}

export const W = 'doi:10.1016/j.jad.2020.01.001'

export const rowContext = (rowId = 'o1', extra: Record<string, unknown> = {}) => ({
  row_id: rowId, outcome: 'ADHD-RS total score', comparison: 'methylphenidate vs placebo', population: 'adults', timepoint: '8 weeks',
  unit: 'ADHD-RS points', analysis: 'unadjusted', kind: 'continuous', locator: 'Table 2 · row 1', ...extra,
})
/** 区间不含 0 时 p = 0.004，含 0 时 p = 0.4（引擎会核对 p 与区间是否一致） */
export const effect = (value: number, over: Record<string, unknown> = {}) => ({ metric: 'smd', value, ci_low: value - 0.3, ci_high: value + 0.3, n: 212, p_value: Math.abs(value) > 0.3 ? 0.004 : 0.4, higher_is_better: false, ...over })
export const rowItem = (rowId: string, value: number, ctxExtra: Record<string, unknown> = {}) => ({
  kind: 'row', op: 'add', subject: `row:${rowId}`, payload: { kind: 'row', context: rowContext(rowId, ctxExtra), effect: effect(value), direction: null },
})
export const reExtractItem = (rowId: string, value: number, peeked = false) => ({
  kind: 'review', op: 'endorse', subject: `row:${rowId}`, payload: { kind: 'review', reason: null, re_extraction: { effect: effect(value), direction: null }, peeked },
})

export const card: EvidenceWorkCard = {
  id: 'openalex:W3001234567', doi: '10.1016/j.jad.2020.01.001', pmid: '31900000', title: 'Methylphenidate for adult ADHD: a randomised trial', year: 2020,
  authors: ['A. Author', 'B. Author'], venue: { id: 'openalex:S123', name: 'Journal of Affective Disorders', type: 'journal', is_oa: false, issn_l: '0165-0327', publisher: 'Elsevier' },
  publication_type: 'article', topics: [{ id: 'openalex:T10537', display_name: 'Attention Deficit Hyperactivity Disorder' }], keywords: ['Methylphenidate'], mesh: ['Methylphenidate'],
  abstract: 'should never be stored', language: 'en', cited_by_count: 31, is_open_access: false, oa_url: null, is_retracted: false,
}

export interface FakeUser extends GhUser { permission: Permission }

/** 假 GitHub：内存里的 issue / 评论 / 用户；记录每次写操作 */
export function fakeGitHub(input: { issues: GhIssue[]; comments?: Record<number, GhComment[]>; users: FakeUser[] }) {
  const log: Array<{ op: string; issue?: number; args?: unknown }> = []
  const issues = input.issues.map((i) => ({ ...i, labels: [...i.labels] }))
  const comments = new Map<number, GhComment[]>(Object.entries(input.comments ?? {}).map(([k, v]) => [Number(k), [...v]]))
  const gh: GitHub = {
    owner: 'o', name: 'r',
    async listIssues({ labels, state }) { return issues.filter((i) => (state ?? 'open') === 'all' || i.state === (state ?? 'open')).filter((i) => i.labels.some((l) => l.name === labels)) },
    async getIssue(n) { return issues.find((i) => i.number === n) ?? null },
    async listComments(n) { return comments.get(n) ?? [] },
    async getUser(login) { const u = input.users.find((x) => x.login === login); return u ? { id: u.id, login: u.login, type: u.type, created_at: u.created_at } : null },
    async getPermission(login) { return input.users.find((x) => x.login === login)?.permission ?? 'none' },
    async addLabels(n, labels) { log.push({ op: 'addLabels', issue: n, args: labels }); const i = issues.find((x) => x.number === n); if (i) for (const l of labels) if (!i.labels.some((x) => x.name === l)) i.labels.push({ name: l }) },
    async removeLabel(n, label) { log.push({ op: 'removeLabel', issue: n, args: label }); const i = issues.find((x) => x.number === n); if (i) i.labels = i.labels.filter((x) => x.name !== label) },
    async comment(n, body) { log.push({ op: 'comment', issue: n, args: body }); return 9000 + log.length },
    async close(n, reason) { log.push({ op: 'close', issue: n, args: reason }); const i = issues.find((x) => x.number === n); if (i) i.state = 'closed' },
    async createIssue(i) { log.push({ op: 'createIssue', args: i }); return 777 },
  }
  return { gh, log, issues }
}

/** 假 issue、假评论、假账号共用的「现在」：写死，测试不随真实日期变 */
export const FIXTURE_NOW = new Date('2026-10-31T09:00:00Z')

/** 假账号：注册于 `now` 之前 `ageDays` 天。`now` 要与流程里用的「现在」是同一个（默认 FIXTURE_NOW），不取真实时间——否则账号年龄会随运行那天变 */
export const user = (id: number, login: string, permission: Permission = 'none', ageDays = 400, now: Date = FIXTURE_NOW): FakeUser =>
  ({ id, login, type: 'User', created_at: new Date(now.getTime() - ageDays * 86_400_000).toISOString(), permission })

export const issue = (number: number, login: string, id: number, body: string, labels: string[] = ['annotation']): GhIssue =>
  ({ number, title: '[annotate]', body, state: 'open', labels: labels.map((name) => ({ name })), user: { id, login, type: 'User' }, created_at: '2026-10-31T00:00:00Z', updated_at: '2026-10-31T00:00:00Z' })

export const comment = (id: number, login: string, uid: number, body: string): GhComment => ({ id, body, user: { id: uid, login, type: 'User' }, created_at: '2026-10-31T01:00:00Z' })

export function fakeOpenAlex(mode: 'found' | 'not_found' | 'error' = 'found', list: EvidenceWorkCard[] | null = null): OpenAlex {
  return {
    async fetchCard() { return mode === 'found' ? { kind: 'found', card: { ...card, abstract: null } } : { kind: mode } },
    async listCards() { return list },
    async harvestCards(_filter, total) { return mode === 'error' ? { cards: (list ?? []).slice(0, 1), complete: false, pages: 1 } : { cards: (list ?? []).slice(0, total), complete: true, pages: 1 } },
  }
}

/** 假 git：记录命令；`diff --cached` 回非空让 commit 走下去；`push` 可按次数失败 */
export function fakeGit(failPushes = 0, passFirst = 0) {
  const calls: string[][] = []
  let pushes = 0
  const git = (args: string[]) => {
    calls.push(args)
    if (args[0] === 'diff') return 'data/x\n'
    if (args[0] === 'push' && pushes++ >= passFirst && pushes <= passFirst + failPushes) throw new Error('rejected')
    return ''
  }
  return { git, calls }
}

// ── 特征测试（字节级）用的冻结夹具与快照 ──────────────────────────────────────────────

/** 冻结夹具仓的规则参数：写死在这里，不拷真实仓的（那边改参数是正常的事，不该让字节快照跟着变） */
export const FROZEN_CONFIG = {
  quorum: { tier: 'contributor', threshold: 0.5, confidence: 0.8, min_independent: 2, min_disputers: 2 },
  row: { require_re_extraction: true, tolerance: { relative: 0.005, absolute: 0.005 } },
  min_tier: { binding: 'editor', independence: 'editor', appraisal: 'editor' },
  model_min_confidence: 0.5,
  abuse: { min_account_age_days: 7, daily_issue_limit: 20, daily_assertion_limit: 200, max_assertions_per_issue: 60, max_rows_per_work: 20, max_quote_chars: 300 },
  queue: { stale_days: 30 },
  export: { label: 'Frozen fixture', shard_bits: 8 },
  store: { max_part_mb: 2 },
  import: { max_items_per_package: 3, max_tags_per_work: 4 },
}

const frozenConcept = (id: string, en: string, aliases: string[] = [], over: Record<string, unknown> = {}) => ({
  id, facet: id.slice(2, id.indexOf('/')), label: { zh: en, en }, aliases, broader: [] as string[], mappings: {}, default_kind: null, default_higher_is_better: null, status: 'active', replaced_by: null, ...over,
})
/** 冻结夹具仓的概念：五个分面各有；有上位、有停用并指向替代的、有「暴露」类干预 */
export const FROZEN_CONCEPTS = [
  frozenConcept('c:comparison/placebo', 'Placebo', ['sham', 'vs placebo']),
  frozenConcept('c:intervention/stimulant-medication', 'Stimulant medication', ['stimulants']),
  frozenConcept('c:intervention/methylphenidate', 'Methylphenidate', ['MPH'], { broader: ['c:intervention/stimulant-medication'], mappings: { mesh: 'D008774' } }),
  frozenConcept('c:intervention/atomoxetine', 'Atomoxetine'),
  frozenConcept('c:intervention/prenatal-exposure', 'Prenatal exposure'),
  frozenConcept('c:intervention/old-name', 'Old name', [], { status: 'deprecated', replaced_by: 'c:intervention/atomoxetine' }),
  frozenConcept('c:outcome/adhd-symptoms', 'ADHD symptoms', ['ADHD-RS total score', 'hyperactivity'], { default_kind: 'continuous', default_higher_is_better: false }),
  frozenConcept('c:outcome/sleep-quality', 'Sleep quality', ['PSQI']),
  frozenConcept('c:population/adults', 'Adults', ['adult']),
  frozenConcept('c:population/children', 'Children', ['child']),
  frozenConcept('c:timepoint/8-weeks', '8 weeks', ['week 8']),
]
export const FROZEN_TAGS = {
  tags: {
    adhd: { label: 'ADHD', aliases: ['attention deficit hyperactivity disorder'] },
    methylphenidate: { label: 'Methylphenidate', aliases: ['mph'] },
    sleep: { label: 'Sleep', aliases: [] as string[] },
    adults: { label: 'Adults', aliases: ['adult'] },
  },
}

/**
 * 冻结夹具仓：config/ 与 vocab/ 都从上面的常量写出（不看真实仓），data/ 是空的。研究设计的取值取引擎常量——
 * 引擎改了那张表，结构闸本来就要求词表跟着改。
 */
export function makeFrozenRepo(designs: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'smt-frozen-'))
  const put = (rel: string, text: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text) }
  put('config/smt.config.json', `${JSON.stringify(FROZEN_CONFIG, null, 2)}\n`)
  put('config/roles.json', `${JSON.stringify({ roles: { 'gh:9': 'maintainer', 'gh:7': 'editor', 'gh:10': 'maintainer' } })}\n`)
  put('config/blocklist.json', `${JSON.stringify({ blocked: [] })}\n`)
  put('config/seeds.json', `${JSON.stringify({ filters: 'has_doi:true', topics: [{ id: 'openalex:T10537', name: 'ADHD', take: 2, recent: 1 }] })}\n`)
  put('vocab/facets.json', `${JSON.stringify({ facets: {
    design: { label: { zh: '研究设计', en: 'Study design' }, values: [...designs], maps_to: 'study_type', locator_required: true },
    population_age: { label: { zh: '人群年龄', en: 'Population age' }, values: ['children', 'adults', 'mixed', 'unsure'], maps_to: null, locator_required: false },
  } }, null, 2)}\n`)
  for (const facet of ['comparison', 'intervention', 'outcome', 'population', 'timepoint']) {
    put(`vocab/concepts/${facet}.jsonl`, FROZEN_CONCEPTS.filter((c) => c.facet === facet).map((c) => `${JSON.stringify(c)}\n`).join(''))
  }
  put('vocab/tags.json', `${JSON.stringify(FROZEN_TAGS, null, 2)}\n`)
  put('vocab/bindings.jsonl', '')
  mkdirSync(join(root, 'data', 'assertions'), { recursive: true })
  mkdirSync(join(root, 'data', 'works'), { recursive: true })
  put('data/actors.jsonl', '')
  put('data/REDACTIONS.md', '# 抹名记录\n\n')
  put('data/sample.json', JSON.stringify({ generated_at: null, topics: [] }))
  return root
}

interface SnapshotState { store: Record<string, unknown>; used: Set<string> }
const snapshotStates = new Map<string, SnapshotState>()
const UPDATING = process.env.SMT_UPDATE_SNAPSHOTS === '1'
/** 只跑一部分测试（按名字挑、跳过，或只跑标了 only 的）：这时没用到的名字不能当成过期的 */
const PARTIAL_RUN = [...process.execArgv, ...(process.env.NODE_OPTIONS ?? '').split(/\s+/)].some((arg) => /^--test-(name-pattern|skip-pattern|only)\b/.test(arg))
const writeSnapshot = (file: string, store: Record<string, unknown>): void => {
  writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(store).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`)
}
/** 这个进程里某份快照有哪些名字没被用到。只在整份都跑、全部通过时才有意义（见 settleSnapshots） */
export const unusedSnapshotNames = (file: string): string[] => {
  const state = snapshotStates.get(file)
  return state ? Object.keys(state.store).filter((name) => !state.used.has(name)).sort() : []
}
/**
 * 进程收尾时处理没用到的名字：比对模式下报出来并让进程失败；更新模式下从文件里去掉。
 * 只跑了一部分测试、或有测试失败（后面的快照可能根本没走到）时不动——否则会把别的测试的快照当成过期的删掉。
 */
function settleSnapshots(): void {
  if (PARTIAL_RUN || (process.exitCode !== undefined && process.exitCode !== 0)) return
  for (const [file, state] of snapshotStates) {
    const unused = unusedSnapshotNames(file)
    if (unused.length === 0) continue
    if (UPDATING) { for (const name of unused) delete state.store[name]; writeSnapshot(file, state.store); continue }
    console.error(`快照 ${file} 里有没人用的名字：${unused.join('、')}。测试删了或改了名的话，带 SMT_UPDATE_SNAPSHOTS=1 整份重跑这个测试文件，把它们去掉`)
    process.exitCode = 1
  }
}
/**
 * 特征测试的快照：`file` 是一份 JSON（名字 → 值），值先过一遍 JSON（与存进文件的样子一致）再逐字比。
 * 有意改了行为、确认差异之后，带 `SMT_UPDATE_SNAPSHOTS=1` 重跑那个测试文件：用到的名字写成新值，其余的原样留着；
 * 整份都跑了且全部通过时，没再用到的名字在进程收尾时去掉（带 `--test-name-pattern` 之类只跑一部分时不去）。
 * 平时比对：快照里多出来、没有测试在用的名字，同样在进程收尾时报出来并让这个测试文件失败。
 */
export function matchSnapshot(file: string, name: string, actual: unknown): void {
  const value: unknown = JSON.parse(JSON.stringify(actual ?? null))
  let state = snapshotStates.get(file)
  if (!state) {
    if (snapshotStates.size === 0) process.once('exit', settleSnapshots)
    state = { store: existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {}, used: new Set() }
    snapshotStates.set(file, state)
  }
  state.used.add(name)
  if (UPDATING) {
    state.store[name] = value
    writeSnapshot(file, state.store)
    return
  }
  assert.ok(name in state.store, `快照 ${file} 里没有「${name}」：确认是有意新增之后，带 SMT_UPDATE_SNAPSHOTS=1 重跑`)
  assert.deepEqual(value, state.store[name], `「${name}」与快照不同（${file}）。这是特征测试：不是有意改行为就是改坏了；有意的话带 SMT_UPDATE_SNAPSHOTS=1 重跑并在提交里说明`)
}

/** 目录下每个文件的字节数与 sha256（相对路径、按路径排序） */
export function hashTree(dir: string): Record<string, { bytes: number; sha256: string }> {
  const out: Record<string, { bytes: number; sha256: string }> = {}
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) { walk(full); continue }
      const bytes = readFileSync(full)
      out[relative(dir, full).split('\\').join('/')] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

// ── 冻结夹具仓里的账本 ───────────────────────────────────────────────────────────

export const FROZEN_T0 = Date.parse('2026-03-01T00:00:00.000Z')
export const FROZEN_DAY = 86_400_000
const T0 = FROZEN_T0
const DAY = FROZEN_DAY
const WA = 'doi:10.1016/j.jad.2020.01.001'
const WB = 'doi:10.1000/second'
const WC = 'openalex:W4200000042'
const WD = 'pmid:123'
const WE = 'doi:10.1000/nosnap'
const WF = 'doi:10.1000/animal'
const WG = 'doi:10.1000/exposure'
/** 与 WA 落在同一个分片（作品键的 sha256 前两位相同），键排在 WA 前面、写入却在它后面：分片内的先后只能靠导出自己排 */
const WH = 'doi:10.1000/same-shard-758'

export const FROZEN_WORKS = { WA, WB, WC, WD, WE, WF, WG, WH }

const cardOf = (over: Partial<EvidenceWorkCard>): EvidenceWorkCard => ({ ...card, abstract: null, pmid: null, ...over })

/**
 * 冻结夹具仓里摆一份账本，回仓根。每一步的时刻都是写死的（从 FROZEN_T0 起），所以断言编号、账本字节、导出字节都不随运行变。
 * 摆了什么见 export-bytes.test.ts 的头注。
 */
export async function buildFrozenLedger(): Promise<string> {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  const all: EvidenceAnnotation[] = []
  let tick = 0
  const actor = (id: number, tier: Actor['tier'] = 'contributor'): Actor => ({ id: `gh:${id}`, login: `u${id}`, tier, type: 'User', created_at: '2020-01-01T00:00:00Z' })
  /** 一条 issue 的表单 → 断言，写进月片。`at` 不给就比上一条晚一分钟 */
  const ingest = (issue: number, by: Actor, work: string, items: unknown[], at?: number): EvidenceAnnotation[] => {
    const when = new Date(at ?? T0 + ++tick * 60_000)
    const r = validateSubmission({ form: FORM_ID, work_id: work, items }, by, { config, facets: vocab.facets, existing: all, now: when, source: { issue, form: FORM_ID } })
    assert.deepEqual(r.rejected, [], `夹具里的第 ${issue} 条不该有拒收`)
    appendAssertions(r.accepted, when, root)
    all.push(...r.accepted)
    return r.accepted
  }
  const tag = (label: string) => ({ kind: 'tag', op: 'add', payload: { kind: 'tag', tag: label } })
  const review = (op: 'endorse' | 'dispute' | 'unsure', subject: string, reason: string | null = null) => ({ kind: 'review', op, subject, payload: { kind: 'review', reason } })
  const facet = (name: string, value: string, locator?: string) => ({ kind: 'facet', op: 'add', payload: { kind: 'facet', facet: name, value, ...(locator ? { locator } : {}) } })
  const snap = (work_id: string, aliases: string[], c: EvidenceWorkCard | null, day = 0) => appendWork({ work_id, aliases, card: c, snapshot_at: new Date(T0 - DAY + day * 1000).toISOString(), snapshot_source: 'openalex' }, root)

  // 名片：WA 有别名；WB 普通；WC 名片为空；WD 只有名片没人表态；WE 没有名片；WF 动物研究；WG 暴露类干预；WH 与 WA 同分片、只有模型建议
  // 输入故意不按导出的次序摆（别名倒着写、后提交的出处字典序在前、维护者登录名逆序、WH 的键小却写在后）：
  // 导出里的排序要靠它自己排出来。账本读进来时已按时刻排好，所以「断言次序」这一项由 export-bytes.test.ts 里倒着喂的那条测试守
  snap(WA, ['pmid:31900000', 'openalex:W3001234567'], cardOf({ keywords: ['Methylphenidate', 'Adults', 'PSQI', 'Hyperactivity', 'Cohort Studies'], mesh: ['Methylphenidate', 'Adult', 'Double-Blind Method'] }))
  snap(WA, ['pmid:31900000', 'openalex:W3001234567'], cardOf({ keywords: ['Methylphenidate', 'Adults', 'PSQI', 'Hyperactivity', 'Cohort Studies'], mesh: ['Methylphenidate', 'Adult', 'Double-Blind Method'], cited_by_count: 32 }), 1)
  snap(WB, ['openalex:W2'], cardOf({ id: 'openalex:W2', doi: '10.1000/second', title: 'Atomoxetine and methylphenidate in children: a cohort', year: 2021, keywords: ['Atomoxetine', 'Methylphenidate', 'Child', 'PSQI'], mesh: ['Child'], topics: [] }))
  snap(WC, [], null)
  snap(WD, ['openalex:W4'], cardOf({ id: 'openalex:W4', doi: null, pmid: '123', title: 'Methylphenidate versus placebo in adults with ADHD', year: 2019, keywords: ['Methylphenidate', 'Adults', 'PSQI'], mesh: ['Double-Blind Method'] }))
  snap(WF, [], cardOf({ id: 'openalex:W6', doi: '10.1000/animal', title: 'Methylphenidate in a rat model', year: 2018, keywords: ['Methylphenidate', 'PSQI'], mesh: ['Animals', 'Rats'] }))
  snap(WH, [], cardOf({ id: 'openalex:W8', doi: '10.1000/same-shard-758', title: 'Methylphenidate dosing in adults: a secondary analysis', year: 2022, keywords: ['Methylphenidate', 'Adults'], mesh: [] }))
  snap(WG, [], cardOf({ id: 'openalex:W7', doi: '10.1000/exposure', title: 'Prenatal exposure and later ADHD symptoms in children', year: 2017, keywords: ['Prenatal exposure', 'PSQI', 'Children'], mesh: [] }))

  // WA：标签四种去向
  ingest(1, actor(1), WA, [
    tag('ADHD'), tag('Sleep'), tag('Stimulants'), tag('Withdrawn'),
    facet('design', 'rct', 'Methods para 2'), facet('population_age', 'adults'),
    rowItem('o1', -0.42, { reviewed: true }), rowItem('o2', -0.1, { outcome: 'Sleep quality' }), rowItem('o3', -0.5, { outcome: 'Some unlisted scale', population: 'Mixed sample', timepoint: 'Day 3' }),
    { kind: 'row', op: 'add', payload: { kind: 'row', context: rowContext('o4', { outcome: 'Another unlisted scale', kind: 'binary' }), effect: null, direction: 'favours' } },
  ])
  ingest(2, actor(2), WA, [
    review('endorse', 'tag:adhd'), review('dispute', 'tag:sleep', 'the paper does not measure sleep at all'), review('dispute', 'tag:stimulants', 'not about stimulants as a class'),
    review('endorse', 'facet:design'), reExtractItem('o1', -0.421), reExtractItem('o2', -0.4),
  ])
  ingest(3, actor(3), WA, [review('dispute', 'tag:stimulants', 'agree with the objection above'), review('unsure', 'tag:sleep'), facet('design', 'rct', 'Abstract-Methods'), reExtractItem('o1', -0.42, true)])
  ingest(4, actor(1), WA, [{ kind: 'tag', op: 'remove', payload: { kind: 'tag', tag: 'Withdrawn' } }])
  // 黑名单里的人：留档不计
  ingest(5, actor(8), WA, [tag('Blocked tag'), facet('design', 'rct', 'Blocked locator'), review('unsure', 'tag:adhd'), review('endorse', 'tag:sleep')])
  // 编辑层：绑定（绑上、明确不绑）、独立性、偏倚评估
  ingest(6, actor(7, 'editor'), WA, [
    { kind: 'binding', op: 'add', subject: 'binding:adhd', payload: { kind: 'binding', topic: { id: 'openalex:T10537', display_name: 'Attention Deficit Hyperactivity Disorder' } } },
    { kind: 'binding', op: 'add', subject: 'binding:sleep', payload: { kind: 'binding', topic: null } },
    { kind: 'binding', op: 'add', subject: 'binding:stimulants', payload: { kind: 'binding', topic: { id: 'openalex:T2', display_name: 'Stimulants' } } },
    { kind: 'independence', op: 'set', subject: 'row:o1', payload: { kind: 'independence', study_id: 'nct:1', dependence_id: 'nct:1', independence_verified: true } },
    { kind: 'appraisal', op: 'add', payload: { kind: 'appraisal', tool: 'rob2', overall: 'low', source: 'Cochrane review 2021, table 3' } },
  ])
  // 用别名提交的那一篇（作品键与名片的键不同）
  ingest(7, actor(4), 'pmid:31900000', [tag('Adults')])
  // WB：研究设计 2:0 但没写出处；一行只有一人抄
  ingest(8, actor(3), WB, [facet('design', 'cohort'), rowItem('o1', -0.2, { population: 'children' })])
  ingest(9, actor(4), WB, [review('endorse', 'facet:design')])
  // WC（名片为空）、WE（没有名片）：各一个待定标签；WF、WG 各一个成立的干预标签
  ingest(10, actor(5), WC, [tag('ADHD')])
  ingest(11, actor(5), WE, [tag('ADHD')])
  for (const [n, w, label] of [[12, WF, 'Methylphenidate'], [14, WG, 'Prenatal exposure']] as const) {
    ingest(n, actor(5), w, [tag(label)])
    ingest(n + 1, actor(6), w, [review('endorse', `tag:${label.toLowerCase()}`)])
  }
  // 导出前五天才提出的待定：不算久未解决
  ingest(16, actor(6), WB, [tag('Recent')], T0 + 35 * DAY)

  // 样本脚本写的模型建议（不是贡献包）
  const sample = (work: string, label: string, at: number): EvidenceAnnotation => {
    const base = { work_id: work, kind: 'tag' as const, op: 'add' as const, subject: `tag:${label.toLowerCase()}`, by: { kind: 'model' as const, id: 'smt-sample', tier: 'model' as const, model_version: '2026-03-02' }, payload: { kind: 'tag' as const, tag: label }, source: { sample: 'openalex:T10537', form: 'sample/1' } }
    return { id: annotationId(base), at: new Date(at).toISOString(), ...base, note: null, supersedes: null }
  }
  appendAssertions([sample(WA, 'ADHD', T0 + DAY), sample(WD, 'Adults', T0 + DAY + 1)], new Date(T0 + DAY), root)

  // 贡献包：外部模型先后两版（第二版对 WA 的回答变了、对 WB 的没变）；读摘要判角色的模型；一个包里带坏条目
  const pkg = (name: string, id: string, version: string, items: unknown[]) => { mkdirSync(join(root, 'imports'), { recursive: true }); writeFileSync(join(root, 'imports', name), `${JSON.stringify({ tagger: { id, version }, items })}\n`) }
  const t = (label: string, confidence: number | null = 0.9) => ({ tag: label, confidence })
  pkg('fixture-model.json', 'fixture-model', 'v1', [
    { work_id: WA, tags: [t('Methylphenidate'), t('Atomoxetine', 0.6), t('Adults', null)] },
    { work_id: WB, tags: [t('Atomoxetine'), t('Methylphenidate', 0.7), t('Children')] },
    { work_id: WD, tags: [t('Methylphenidate')] },
  ])
  await runImport({ root, now: () => new Date(T0 + 2 * DAY), log: () => {} })
  pkg('fixture-model.json', 'fixture-model', 'v2', [
    { work_id: 'openalex:W3001234567', tags: [t('Methylphenidate'), t('Adults', 0.8), t('Low', 0.1)] },
    { work_id: WB, tags: [t('Atomoxetine'), t('Methylphenidate', 0.7), t('Children')] },
    { work_id: WG, tags: [t('Prenatal exposure'), t('Children')] },
  ])
  pkg('roles.json', 'smt-abstract-roles', 'p1', [
    { work_id: WA, tags: [t('Methylphenidate'), t('vs placebo'), t('Adults'), t('ADHD-RS total score')] },
    { work_id: WF, tags: [t('PSQI')] },
    { work_id: WH, tags: [t('Methylphenidate'), t('Adults', 0.7)] },
  ])
  await runImport({ root, now: () => new Date(T0 + 3 * DAY), log: () => {} })

  // 词表绑定：机器的不收；adhd 有一条旧的（被编辑裁决盖过）；sleep 有一条更新的（盖过编辑裁决）；同一个键两条取新的
  const binding = (tag_key: string, kind: string, bound_at: string, topic_id: string | null = 'openalex:T1') => ({ tag_key, topic_id, topic_name: topic_id ? 'Topic' : null, kind, confidence: 0.4, bound_at, bound_by: 'gh:9', note: null })
  appendJsonl(join(root, 'vocab', 'bindings.jsonl'), [
    binding('machine-only', 'machine', '2026-01-01T00:00:00Z'), binding('adhd', 'curated', '2026-01-01T00:00:00Z'), binding('sleep', 'curated', '2027-01-01T00:00:00Z', 'openalex:T9'),
    binding('twice', 'curated', '2026-01-01T00:00:00Z'), binding('twice', 'rejected', '2026-02-01T00:00:00Z', null),
  ])
  writeFileSync(join(root, 'config', 'blocklist.json'), `${JSON.stringify({ blocked: ['gh:8'] })}\n`)
  appendJsonl(join(root, 'data', 'actors.jsonl'), [{ id: 'gh:9', login: 'maint', seen_at: '2026-03-01T00:00:00.000Z' }, { id: 'gh:7', login: 'ed', seen_at: '2026-03-01T00:00:00.000Z' }, { id: 'gh:10', login: 'admin', seen_at: '2026-03-01T00:00:00.000Z' }])
  appendJsonl(join(root, 'data', 'gold', 'gold.jsonl'), [{ work_id: WA, tags: ['ADHD', 'Methylphenidate'], design: 'rct', by: 'gh:9', at: '2026-03-02T00:00:00Z' }, { work_id: WB, tags: [], design: 'cohort', by: 'gh:9', at: '2026-03-02T00:00:00Z' }])
  appendJsonl(join(root, 'data', 'model-reference', 'reader.jsonl'), [{ work_id: WA, tags: ['adhd', 'adults'], by: 'model:reader', at: '2026-03-02T00:00:00Z' }, { work_id: WD, tags: ['methylphenidate'], by: 'model:reader', at: '2026-03-02T00:00:00Z' }])
  mkdirSync(join(root, 'data', 'model-candidates'), { recursive: true })
  writeFileSync(join(root, 'data', 'model-candidates', 'smt-abstract-effects-m1.json'), `${JSON.stringify({ format: 1, model: { id: 'smt-abstract-effects', version: 'm1' }, items: [
    { work_id: WA, abstract_sha256: 'a'.repeat(64), estimates: [
      { outcome: 'ADHD-RS total score', comparison: 'placebo', timepoint: '8 weeks', ...effect(-0.4), p_value: 0.004, higher_is_better: false, direction: 'favours' },
      { outcome: 'Unlisted thing', comparison: null, timepoint: null, metric: 'or', value: 1.4, ci_low: null, ci_high: null, n: null, p_value: null, higher_is_better: null, direction: null },
    ] },
  ] })}\n`)
  return root
}
