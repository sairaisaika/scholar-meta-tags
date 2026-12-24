/**
 * 候选数字（模型层，永不进结果行、永不计票、永不汇总）：
 *   · 仓里：`data/model-candidates/<模型 id>-<版本>.json`，一个模型一次读摘要的回答——每篇作品若干条效应量候选
 *     （度量、值、区间、样本量、精确 p、结局、对照、时间点）与摘要的 sha256；不存摘要原文、不存原文片段。
 *   · 导出：旁路文件 `candidates.json`（不在引擎契约里），作品页显示为「模型从摘要读出、未经核对」，
 *     可以一键开盲复录：你不看候选、自己从原文抄一遍，比对一致后才把你抄的数字填进表单，照常提交成你的一行（那一行还要别人再盲复录）。
 *   · 同框的候选在作品页画成候选森林图：只画逐项的点与区间，不出汇总菱形。
 * 这里只做形状与范围的检查（导出用、结构闸用），规则同表单里的一行：区间要包住点估计、比值类要为正、样本量是正整数、p 在 (0, 1]。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EVIDENCE_DIRECTIONS, normalizeTag, resolveConcepts } from 'scholar-meta'
import type { EvidenceConcept, EvidenceDirection } from 'scholar-meta'
import { canonical, listFiles, sha256 } from './store.js'

/** 候选能用的度量（引擎 `EVIDENCE_EFFECT_METRICS` 去掉 `other`：说不清是什么的数不进候选） */
export const CANDIDATE_METRICS = ['smd', 'md', 'hedges_g', 'cohens_d', 'or', 'rr', 'hr', 'r', 'prevalence'] as const
export type CandidateMetric = (typeof CANDIDATE_METRICS)[number]
/** 比值类：画在对数轴上，值与区间必须为正 */
export const RATIO_METRICS: ReadonlySet<CandidateMetric> = new Set(['or', 'rr', 'hr'])
export const CANDIDATES_FORMAT = 1
/** 每篇最多几条候选（与提示词一致） */
export const CANDIDATE_LIMIT = 4

export interface CandidateEstimate {
  outcome: string | null
  comparison: string | null
  timepoint: string | null
  metric: CandidateMetric
  value: number
  ci_low: number | null
  ci_high: number | null
  n: number | null
  p_value: number | null
  higher_is_better: boolean | null
  direction: EvidenceDirection | null
}
export interface CandidateFile {
  format: number
  model: { id: string; version: string }
  items: Array<{ work_id: string; abstract_sha256: string; estimates: CandidateEstimate[] }>
}
/** 导出里的一条：加上模型与解析到的结局概念 */
export interface CandidateRow extends CandidateEstimate { model: string; version: string; outcome_id: string | null; abstract_sha256: string }
export interface CandidatesExport {
  format: number
  /** 模型 → 作品数与候选数 */
  models: Array<{ id: string; version: string; works: number; estimates: number }>
  counts: { works: number; estimates: number }
  /** 作品键 → 候选（已排序） */
  works: Record<string, CandidateRow[]>
}
export interface CandidateProblem { file: string; where: string; code: string }

/** 候选数字文件的模型 id：比仓库层的 `MODEL_ID` 窄（以字母开头、不许点与下划线、2–41 个字符），是另一条规则 */
const CANDIDATE_MODEL_ID = /^[a-z][a-z0-9-]{1,40}$/
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/
const SHA = /^[0-9a-f]{64}$/
const TEXT_MAX = 80
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const optText = (x: unknown) => x === null || (typeof x === 'string' && x.trim().length > 0 && x.length <= TEXT_MAX)

/** 一条候选的问题码（空 ＝ 合法） */
export function estimateIssues(e: unknown): string[] {
  if (!e || typeof e !== 'object') return ['not_object']
  const x = e as Record<string, unknown>
  const out: string[] = []
  const keys = ['outcome', 'comparison', 'timepoint', 'metric', 'value', 'ci_low', 'ci_high', 'n', 'p_value', 'higher_is_better', 'direction']
  for (const k of Object.keys(x)) if (!keys.includes(k)) out.push(`unknown_field:${k}`)
  if (!(CANDIDATE_METRICS as readonly unknown[]).includes(x.metric)) out.push('metric')
  if (!isNum(x.value)) out.push('value')
  for (const k of ['ci_low', 'ci_high', 'p_value', 'n'] as const) if (!(x[k] === null || isNum(x[k]))) out.push(k)
  if ((x.ci_low === null) !== (x.ci_high === null)) out.push('ci_half')
  if (isNum(x.value) && isNum(x.ci_low) && isNum(x.ci_high) && !(x.ci_low <= x.value && x.value <= x.ci_high)) out.push('ci_order')
  if (RATIO_METRICS.has(x.metric as CandidateMetric) && [x.value, x.ci_low, x.ci_high].some((v) => isNum(v) && v <= 0)) out.push('ratio_not_positive')
  if (isNum(x.n) && !(Number.isInteger(x.n) && x.n > 0)) out.push('n')
  if (isNum(x.p_value) && !(x.p_value > 0 && x.p_value <= 1)) out.push('p_value')
  if (!(x.higher_is_better === null || typeof x.higher_is_better === 'boolean')) out.push('higher_is_better')
  if (!(x.direction === null || (EVIDENCE_DIRECTIONS as readonly unknown[]).includes(x.direction))) out.push('direction')
  for (const k of ['outcome', 'comparison', 'timepoint'] as const) if (!optText(x[k])) out.push(k)
  return out
}

/** 读 `data/model-candidates/*.json`：文件、作品、候选三层的问题都报出来（结构闸要求为空）；合法的照收 */
export function loadCandidates(root: string, knownWorks: ReadonlySet<string>): { files: CandidateFile[]; problems: CandidateProblem[] } {
  const files: CandidateFile[] = []
  const problems: CandidateProblem[] = []
  for (const path of listFiles(join(root, 'data', 'model-candidates'), (n) => n.endsWith('.json'))) {
    const file = path.slice(root.length + 1)
    let raw: unknown
    try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch { problems.push({ file, where: '', code: 'not_json' }); continue }
    const f = raw as Partial<CandidateFile>
    if (f.format !== CANDIDATES_FORMAT) { problems.push({ file, where: '', code: 'format' }); continue }
    if (!f.model || !CANDIDATE_MODEL_ID.test(String(f.model.id)) || !VERSION.test(String(f.model.version))) { problems.push({ file, where: '', code: 'model' }); continue }
    if (!Array.isArray(f.items)) { problems.push({ file, where: '', code: 'items' }); continue }
    const seen = new Set<string>()
    const items: CandidateFile['items'] = []
    for (const [i, it] of f.items.entries()) {
      const where = `items[${i}]`
      if (!it || typeof it.work_id !== 'string' || !knownWorks.has(it.work_id)) { problems.push({ file, where, code: 'unknown_work' }); continue }
      if (seen.has(it.work_id)) { problems.push({ file, where, code: 'duplicate_work' }); continue }
      seen.add(it.work_id)
      if (typeof it.abstract_sha256 !== 'string' || !SHA.test(it.abstract_sha256)) { problems.push({ file, where, code: 'abstract_sha256' }); continue }
      if (!Array.isArray(it.estimates) || it.estimates.length === 0 || it.estimates.length > CANDIDATE_LIMIT) { problems.push({ file, where, code: 'estimates' }); continue }
      const good: CandidateEstimate[] = []
      it.estimates.forEach((e, j) => {
        const codes = estimateIssues(e)
        if (codes.length) for (const code of codes) problems.push({ file, where: `${where}.estimates[${j}]`, code })
        else good.push(e)
      })
      if (good.length) items.push({ work_id: it.work_id, abstract_sha256: it.abstract_sha256, estimates: good })
    }
    files.push({ format: f.format, model: { id: f.model.id, version: f.model.version }, items })
  }
  return { files, problems }
}

/** 仓里的候选 → 导出旁路文件（确定性：按作品键、模型、结局、度量排序） */
export function buildCandidates(files: readonly CandidateFile[], concepts: readonly EvidenceConcept[]): CandidatesExport {
  const works: Record<string, CandidateRow[]> = {}
  const models: CandidatesExport['models'] = []
  for (const f of [...files].sort((a, b) => (a.model.id < b.model.id ? -1 : a.model.id > b.model.id ? 1 : a.model.version < b.model.version ? -1 : 1))) {
    let n = 0
    for (const it of f.items) {
      for (const e of it.estimates) {
        const outcome_id = e.outcome && normalizeTag(e.outcome) ? resolveConcepts({ outcome: e.outcome }, concepts).outcome ?? null : null
        ;(works[it.work_id] ??= []).push({ ...e, model: f.model.id, version: f.model.version, outcome_id, abstract_sha256: it.abstract_sha256 })
        n++
      }
    }
    models.push({ id: f.model.id, version: f.model.version, works: f.items.length, estimates: n })
  }
  const sorted: Record<string, CandidateRow[]> = {}
  for (const k of Object.keys(works).sort()) sorted[k] = works[k]!.sort((a, b) => canonical(a) < canonical(b) ? -1 : canonical(a) > canonical(b) ? 1 : 0)
  return { format: CANDIDATES_FORMAT, models, counts: { works: Object.keys(sorted).length, estimates: Object.values(sorted).reduce((s, r) => s + r.length, 0) }, works: sorted }
}

export const serializeCandidates = (c: CandidatesExport) => `${JSON.stringify(c)}\n`
export const candidatesHash = (c: CandidatesExport) => sha256(Buffer.from(serializeCandidates(c), 'utf8'))
