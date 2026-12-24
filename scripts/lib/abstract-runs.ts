/**
 * 读摘要的流程（本地、由会话跑；维护者的决定：不放进 CI）：取摘要 → 分批 → 模型读 → 抽查 → 出包 → 摘要删掉。
 * 这里是纯函数部分（CLI 在 scripts/abstracts.ts）：摘要还原、词表清单、抽查样本、三种回答 → 贡献包 / 候选文件、抽查打分。
 * 三种读法，提示词都在仓里 `prompts/abstract-<kind>.txt`（包版本里的 `p<哈希>` 就是它的 sha256 前 12 位，可以核对）：
 *   · design：研究设计 → `imports/smt-abstract-design-…json`（模型层标签）；
 *   · roles：干预、对照（「vs X」）、研究对象、结局 → `imports/smt-abstract-roles-…json`（模型层标签；同议题分组用它的角色）；
 *   · effects：效应量候选 → `data/model-candidates/smt-abstract-effects-…json`（只当候选，永不进结果行）。
 * 摘要只在本地运行目录里待到出包为止；包里只有名字、数字与摘要的 sha256。
 */
import type { EvidenceConcept } from 'scholar-meta'
import { CANDIDATE_LIMIT, CANDIDATE_METRICS, estimateIssues, type CandidateEstimate, type CandidateFile } from './candidates.js'
import type { NeighborRow } from './export-neighbors.js'
import { sha256 } from './store.js'

/** 短于这个长度的摘要当作没有（提示词里同一个数） */
export const MIN_ABSTRACT = 100
export const AUDIT_SIZE = 40
export const AUDIT_SEED = 7

export interface RunItem { work_id: string; title: string; publication_type: string | null; abstract: string; abstract_sha256: string }

export const promptVersion = (model: string, prompt: string) => `${model}-p${sha256(prompt).slice(0, 12)}`

/** OpenAlex 的摘要倒排索引 → 文字（按位置排回去） */
export function abstractFromInverted(inv: unknown): string {
  if (!inv || typeof inv !== 'object') return ''
  const pos: Array<[number, string]> = []
  for (const [word, at] of Object.entries(inv as Record<string, unknown>)) if (Array.isArray(at)) for (const p of at) if (typeof p === 'number') pos.push([p, word])
  return pos.sort((a, b) => a[0] - b[0]).map(([, w]) => w).join(' ')
}

/** 给读的模型看的词表清单：研究对象、干预、对照、结局四节，每个概念一行（上位与「分组用」标注） */
export function vocabText(concepts: readonly EvidenceConcept[]): string {
  const out: string[] = []
  for (const facet of ['population', 'intervention', 'comparison', 'outcome'] as const) {
    const cs = concepts.filter((c) => c.facet === facet && c.status === 'active')
    out.push(`## ${facet} (${cs.length})`)
    for (const c of cs) {
      const par = (c.broader ?? []).map((b) => b.split('/').pop())
      out.push(`- ${c.label.en ?? Object.values(c.label)[0]}${par.length ? `  (under: ${par.join(', ')})` : ''}${(c as { grouping?: boolean }).grouping ? '  [grouping]' : ''}`)
    }
  }
  return `${out.join('\n')}\n`
}

/** 抽查样本：有摘要的里面按作品键排序后用固定种子抽（同一批输入抽到同一批） */
export function auditSample<T extends { work_id: string; abstract: string }>(items: readonly T[], size = AUDIT_SIZE, seed = AUDIT_SEED): T[] {
  const pool = items.filter((x) => x.abstract.length >= MIN_ABSTRACT).sort((a, b) => (a.work_id < b.work_id ? -1 : 1))
  let s = seed >>> 0
  const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const a = [...pool]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] }
  return a.slice(0, Math.min(size, a.length))
}

// ── 回答 → 包 ────────────────────────────────────────────────────────────────
export const DESIGN_LABEL: Record<string, string> = {
  rct: 'Randomized controlled trial', non_randomised_controlled: 'Non-randomized controlled study', cohort: 'Cohort study',
  case_control: 'Case-control study', cross_sectional: 'Cross-sectional study', case_series: 'Case series',
  qualitative: 'Qualitative study', mixed_methods: 'Mixed methods', systematic_review: 'Systematic review',
  meta_analysis: 'Meta-analysis', narrative_review: 'Narrative review', other_primary: 'Original research',
}
export interface TagPackage { contract: string; tagger: { id: string; version: string }; items: Array<{ work_id: string; tags: Array<{ tag: string; confidence: number; rationale: string }> }> }
export interface BuildReport { answered: number; packaged: number; skipped: Record<string, number> }
const bump = (r: Record<string, number>, k: string) => { r[k] = (r[k] ?? 0) + 1 }

export function designPackage(answers: Record<string, unknown>, hashes: Record<string, string>, version: string, contract: string): { pkg: TagPackage; report: BuildReport } {
  const items: TagPackage['items'] = []
  const skipped: Record<string, number> = {}
  for (const w of Object.keys(answers).sort()) {
    const lab = answers[w]
    if (typeof lab !== 'string' || !(lab in DESIGN_LABEL)) { bump(skipped, typeof lab === 'string' ? lab : 'malformed'); continue }
    if (!hashes[w]) { bump(skipped, 'unknown_work'); continue }
    items.push({ work_id: w, tags: [{ tag: DESIGN_LABEL[lab]!, confidence: 0.8, rationale: `design read from the abstract (abstract sha256 ${hashes[w]!.slice(0, 16)})` }] })
  }
  return { pkg: { contract, tagger: { id: MODEL_IDS.design, version }, items }, report: { answered: Object.keys(answers).length, packaged: items.length, skipped } }
}

/** 词表清单里的名字 → 分面（只认清单里写着的名字；模型写错一个字就不收） */
export function vocabNames(vocab: string): Map<string, string> {
  const out = new Map<string, string>()
  let section = ''
  for (const line of vocab.split('\n')) {
    if (line.startsWith('## ')) { section = line.slice(3).split(' (')[0]!; continue }
    if (line.startsWith('- ')) out.set(line.slice(2).replace(/\s+(\(under:.*\))?\s*(\[grouping\])?\s*$/, ''), section)
  }
  return out
}

const ROLE_FIELDS = [['interventions', ['intervention'], 3], ['comparators', ['intervention', 'comparison'], 4], ['population', ['population'], 4], ['outcomes', ['outcome'], 4]] as const
export function rolesPackage(answers: Record<string, unknown>, vocab: string, hashes: Record<string, string>, version: string, contract: string): { pkg: TagPackage; report: BuildReport } {
  const names = vocabNames(vocab)
  const items: TagPackage['items'] = []
  const skipped: Record<string, number> = {}
  for (const w of Object.keys(answers).sort()) {
    const a = answers[w] as Record<string, unknown> | null
    if (a === null) { bump(skipped, 'no_abstract'); continue }
    if (!a || typeof a !== 'object' || !hashes[w]) { bump(skipped, 'malformed'); continue }
    const tags: TagPackage['items'][number]['tags'] = []
    for (const [field, facets, limit] of ROLE_FIELDS) {
      const raw = Array.isArray(a[field]) ? [...new Set((a[field] as unknown[]).filter((x): x is string => typeof x === 'string'))] : []
      const known = raw.filter((name) => (facets as readonly string[]).includes(names.get(name) ?? ''))
      for (let k = 0; k < raw.length - known.length; k++) bump(skipped, `off_vocabulary:${field}`)
      for (const name of known.slice(0, limit)) {
        const what = field === 'population' ? 'population' : field.slice(0, -1)
        tags.push({ tag: field === 'comparators' ? `vs ${name}` : name, confidence: 0.8, rationale: `${what} read from the abstract (abstract sha256 ${hashes[w]!.slice(0, 16)})` })
      }
    }
    if (tags.length === 0) { bump(skipped, 'empty'); continue }
    items.push({ work_id: w, tags })
  }
  return { pkg: { contract, tagger: { id: MODEL_IDS.roles, version }, items }, report: { answered: Object.keys(answers).length, packaged: items.length, skipped } }
}

/** 摘要里原样出现的数（去掉千分位；正负号不计）——模型算出来的数（两组人数相加之类）不收 */
export function literalNumbers(text: string): Set<number> {
  // 只去掉千分位（1,234）；「0,45」「1.2,3.4」这类不拼接。负号（-、−、–）照写：负数必须在摘要里带着负号出现
  const t = text.replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/[−–]/g, '-')
  const out = new Set<number>()
  for (const m of t.matchAll(/(-\s?)?(\d*\.?\d+)/g)) {
    const v = Number(m[2])
    if (!Number.isFinite(v)) continue
    out.add(v)
    if (m[1]) out.add(-v)
  }
  return out
}
const ESTIMATE_KEYS = ['outcome', 'comparison', 'timepoint', 'metric', 'value', 'ci_low', 'ci_high', 'n', 'p_value', 'higher_is_better', 'direction'] as const
export function effectsFile(answers: Record<string, unknown>, abstracts: Record<string, string>, hashes: Record<string, string>, version: string, vocab: string): { file: CandidateFile; report: BuildReport & { estimates: number } } {
  const names = vocabNames(vocab)
  const items: CandidateFile['items'] = []
  const skipped: Record<string, number> = {}
  let estimates = 0
  for (const w of Object.keys(answers).sort()) {
    const list = answers[w]
    if (list === null) { bump(skipped, 'no_abstract'); continue }
    if (!Array.isArray(list) || !hashes[w]) { bump(skipped, 'malformed'); continue }
    if (list.length === 0) { bump(skipped, 'no_numbers'); continue }
    const have = literalNumbers(abstracts[w] ?? '')
    const keep: CandidateEstimate[] = []
    for (const raw of list.slice(0, CANDIDATE_LIMIT) as Array<Record<string, unknown>>) {
      const e = Object.fromEntries(ESTIMATE_KEYS.map((k) => [k, raw?.[k] ?? null])) as Record<string, unknown>
      if (!(CANDIDATE_METRICS as readonly unknown[]).includes(e.metric)) { bump(skipped, 'metric'); continue }
      if ((['value', 'ci_low', 'ci_high', 'n', 'p_value'] as const).some((k) => typeof e[k] === 'number' && !have.has(e[k] as number))) { bump(skipped, 'not_literal'); continue }
      // 结局与对照只收词表清单里的名字（对照写成「vs 名字」）；对不上就置空，不收模型自己的措辞
      if (typeof e.outcome === 'string' && names.get(e.outcome) !== 'outcome') { bump(skipped, 'outcome_off_vocabulary'); e.outcome = null }
      if (typeof e.comparison === 'string') {
        const n = e.comparison.replace(/^vs\.?\s+/i, '')
        if (!['intervention', 'comparison'].includes(names.get(n) ?? '')) { bump(skipped, 'comparison_off_vocabulary'); e.comparison = null } else e.comparison = `vs ${n}`
      }
      if (estimateIssues(e).length > 0) { bump(skipped, 'shape'); continue }
      keep.push(e as unknown as CandidateEstimate)
    }
    if (keep.length) { items.push({ work_id: w, abstract_sha256: hashes[w]!, estimates: keep }); estimates += keep.length }
  }
  return { file: { format: 1, model: { id: MODEL_IDS.effects, version }, items }, report: { answered: Object.keys(answers).length, packaged: items.length, skipped, estimates } }
}

/** 同一模型同一版本已有的包：新读的覆盖同一篇的旧回答，其余保留（包是这个模型当前的回答） */
export function mergeByWork<T extends { work_id: string }>(old: readonly T[], fresh: readonly T[]): T[] {
  const m = new Map(old.map((x) => [x.work_id, x]))
  for (const x of fresh) m.set(x.work_id, x)
  return [...m.values()].sort((a, b) => (a.work_id < b.work_id ? -1 : 1))
}

// ── 抽查打分（参照也是模型：写明）──────────────────────────────────────────────
const PRIMARY = new Set(['rct', 'non_randomised_controlled', 'cohort', 'case_control', 'cross_sectional', 'case_series', 'qualitative', 'mixed_methods', 'other_primary'])
const SECONDARY = new Set(['systematic_review', 'meta_analysis', 'narrative_review'])
const tier = (x: unknown) => (typeof x !== 'string' ? null : PRIMARY.has(x) ? 'primary' : SECONDARY.has(x) ? 'secondary' : x === 'not_a_study' ? 'not_a_study' : null)
export function scoreDesign(ans: Record<string, unknown>, ref: Record<string, unknown>) {
  let judged = 0, tierAgree = 0, tierBoth = 0, specBoth = 0, specAgree = 0
  for (const [w, r] of Object.entries(ref)) {
    if (r === 'cant_tell') continue
    judged++
    const a = ans[w]
    if (tier(a) && tier(r)) { tierBoth++; if (tier(a) === tier(r)) tierAgree++ }
    if (typeof a === 'string' && typeof r === 'string' && a !== 'other_primary' && r !== 'other_primary' && tier(a) && tier(r) && a !== 'not_a_study' && r !== 'not_a_study') { specBoth++; if (a === r) specAgree++ }
  }
  return { judged, tier: `${tierAgree}/${tierBoth}`, specific_design: `${specAgree}/${specBoth}` }
}
export function scoreRoles(ans: Record<string, unknown>, ref: Record<string, unknown>) {
  const F = ['interventions', 'comparators', 'population', 'outcomes'] as const
  const same: Record<string, number> = {}, overlap: Record<string, number> = {}
  let n = 0, conflicts = 0
  const set = (x: unknown, f: string) => { const v = (x as Record<string, unknown> | null)?.[f]; return new Set(Array.isArray(v) ? v.filter((y): y is string => typeof y === 'string') : []) }
  for (const [w, r] of Object.entries(ref)) {
    const a = ans[w]
    if (!r || !a) continue
    n++
    for (const f of F) {
      const A = set(a, f), R = set(r, f)
      const eq = A.size === R.size && [...A].every((x) => R.has(x))
      same[f] = (same[f] ?? 0) + (eq ? 1 : 0)
      overlap[f] = (overlap[f] ?? 0) + (eq || [...A].some((x) => R.has(x)) ? 1 : 0)
    }
    const ai = set(a, 'interventions'), ri = set(r, 'interventions'), ac = set(a, 'comparators'), rc = set(r, 'comparators')
    if ([...ai].some((x) => rc.has(x)) || [...ri].some((x) => ac.has(x)) || (ai.size > 0) !== (ri.size > 0)) conflicts++
  }
  return { papers: n, identical: Object.fromEntries(F.map((f) => [f, `${same[f] ?? 0}/${n}`])), overlapping: Object.fromEntries(F.map((f) => [f, `${overlap[f] ?? 0}/${n}`])), role_conflicts: `${conflicts}/${n}` }
}
export function scoreEffects(ans: Record<string, unknown>, ref: Record<string, unknown>) {
  const F = ['metric', 'value', 'ci_low', 'ci_high', 'n', 'p_value'] as const
  let refN = 0, found = 0, extra = 0, allSame = 0
  const ok: Record<string, number> = {}
  for (const [w, r] of Object.entries(ref)) {
    const a = Array.isArray(ans[w]) ? [...(ans[w] as Array<Record<string, unknown>>)] : []
    for (const e of Array.isArray(r) ? (r as Array<Record<string, unknown>>) : []) {
      refN++
      const hit = a.find((x) => x.metric === e.metric && x.value === e.value) ?? a.find((x) => x.value === e.value)
      if (!hit) continue
      a.splice(a.indexOf(hit), 1); found++
      for (const f of F) ok[f] = (ok[f] ?? 0) + (hit[f] === e[f] ? 1 : 0)
      if (F.every((f) => hit[f] === e[f])) allSame++
    }
    extra += a.length
  }
  return { reference_estimates: refN, found, every_number_identical: `${allSame}/${refN}`, among_found: Object.fromEntries(F.map((f) => [f, `${ok[f] ?? 0}/${found}`])), model_extras: extra }
}

// ── 任务表 ──────────────────────────────────────────────────────────────────────

/** 出包时手上有的全部东西；每种任务的装包函数各取所需 */
export interface PackInput {
  answers: Record<string, unknown>; abstracts: Record<string, string>; hashes: Record<string, string>
  vocab: string; version: string; contract: string
}

/**
 * 回答装成什么。两种去处，各有各的文件形状，用标签分开、不硬凑成一个签名：
 *   · `package`：贡献包，写进 `imports/<模型 id>-<版本>-001.json`；
 *   · `candidates`：候选数字文件，写进 `data/model-candidates/<模型 id>-<版本>.json`。
 */
export type AbstractPacking =
  | { into: 'package'; build: (input: PackInput) => { pkg: TagPackage; report: BuildReport } }
  | { into: 'candidates'; build: (input: PackInput) => { file: CandidateFile; report: BuildReport } }

/** 一种读摘要的任务。提示词在 `prompts/abstract-<任务名>.txt`，任务名就是下面表里的键 */
export interface AbstractTask {
  /** 出的包、回执里记的模型 id */
  modelId: string
  /** 读的模型要不要词表清单（`vocab.txt`） */
  vocab: boolean
  /** 选哪些作品去读：有名片的全部，或从同议题分组里按行挑 */
  select: { from: 'cards' } | { from: 'neighbors'; pick: (row: NeighborRow) => readonly string[] }
  pack: AbstractPacking
  /** 抽查：读的模型的回答对参照的回答 */
  score: (answers: Record<string, unknown>, reference: Record<string, unknown>) => Record<string, unknown>
}

/**
 * 读摘要的任务表：加一种任务 ＝ 在这里加一行（再放一份提示词）。流程（`scripts/abstracts.ts`）只照这张表走，不按任务名分支。
 * 行的先后就是用法里列出来的先后。
 */
const TASKS = {
  design: {
    modelId: 'smt-abstract-design', vocab: false, select: { from: 'cards' }, score: scoreDesign,
    pack: { into: 'package', build: (i) => designPackage(i.answers, i.hashes, i.version, i.contract) },
  },
  roles: {
    modelId: 'smt-abstract-roles', vocab: true, score: scoreRoles,
    select: { from: 'neighbors', pick: (r) => (r.seed.slots.intervention.length > 0 ? [r.work_id] : []) },
    pack: { into: 'package', build: (i) => rolesPackage(i.answers, i.vocab, i.hashes, i.version, i.contract) },
  },
  effects: {
    modelId: 'smt-abstract-effects', vocab: true, score: scoreEffects,
    select: { from: 'neighbors', pick: (r) => r.queue.filter((q) => q !== r.work_id) },
    pack: { into: 'candidates', build: (i) => effectsFile(i.answers, i.abstracts, i.hashes, i.version, i.vocab) },
  },
} satisfies Record<string, AbstractTask>

export type AbstractKind = keyof typeof TASKS
export const ABSTRACT_TASKS: Record<AbstractKind, AbstractTask> = TASKS
export const ABSTRACT_KINDS = Object.keys(ABSTRACT_TASKS) as AbstractKind[]
export const MODEL_IDS = Object.fromEntries(ABSTRACT_KINDS.map((kind) => [kind, ABSTRACT_TASKS[kind].modelId])) as Record<AbstractKind, string>
