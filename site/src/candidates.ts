/**
 * 候选数字旁路文件 `candidates.json`（导出写的，scripts/lib/candidates.ts）：模型从摘要读出、未经核对。
 * 页面只把它们当提示：列出来、能一键开盲复录、同框的画成候选森林图（逐项的点与区间，不出汇总菱形）。永不进结果行、永不汇总。
 * 整个文件只取一次（只有几十篇）；没有这个文件（404）⇒ 没有候选；取不成 ⇒ `failed`（下次再取），页面如实说没取到。
 */
import { EVIDENCE_DIRECTIONS, type EvidenceDirection, type EvidenceEffectMetric, type EvidenceRowEffectInput } from 'scholar-meta'
import { h } from './dom.js'
import { fetchText } from './fetching.js'

export const CANDIDATE_METRICS: readonly EvidenceEffectMetric[] = ['smd', 'md', 'hedges_g', 'cohens_d', 'or', 'rr', 'hr', 'r', 'prevalence']
export const RATIO_METRICS: ReadonlySet<EvidenceEffectMetric> = new Set(['or', 'rr', 'hr'])

export interface Candidate {
  model: string; version: string
  outcome: string | null; outcome_id: string | null; comparison: string | null; timepoint: string | null
  metric: EvidenceEffectMetric; value: number; ci_low: number | null; ci_high: number | null; n: number | null; p_value: number | null
  higher_is_better: boolean | null; direction: EvidenceDirection | null
}
export type CandidateState = { status: 'ok'; works: Map<string, Candidate[]> } | { status: 'failed' }

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const text = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 80) : null)

/** 旁路文件 → 作品键 → 候选；形状不对的条目丢掉（页面不信任何没验过的数） */
export function parseCandidates(raw: unknown): Map<string, Candidate[]> {
  const out = new Map<string, Candidate[]>()
  const works = raw && typeof raw === 'object' && (raw as { format?: unknown }).format === 1 ? (raw as { works?: unknown }).works : null
  if (!works || typeof works !== 'object') return out
  for (const [workId, list] of Object.entries(works as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const rows: Candidate[] = []
    for (const e of list as Array<Record<string, unknown>>) {
      const value = num(e?.value)
      const metric = e?.metric as EvidenceEffectMetric
      if (value === null || !CANDIDATE_METRICS.includes(metric) || typeof e.model !== 'string') continue
      const lo = num(e.ci_low), hi = num(e.ci_high)
      if ((lo === null) !== (hi === null) || (lo !== null && hi !== null && !(lo <= value && value <= hi))) continue
      if (RATIO_METRICS.has(metric) && [value, lo, hi].some((v) => v !== null && v <= 0)) continue
      const n = num(e.n), p = num(e.p_value)
      if ((n !== null && !(Number.isInteger(n) && n > 0)) || (p !== null && !(p > 0 && p <= 1))) continue
      rows.push({
        model: e.model, version: typeof e.version === 'string' ? e.version : '',
        outcome: text(e.outcome), outcome_id: text(e.outcome_id), comparison: text(e.comparison), timepoint: text(e.timepoint),
        metric, value, ci_low: lo, ci_high: hi, n, p_value: p,
        higher_is_better: typeof e.higher_is_better === 'boolean' ? e.higher_is_better : null,
        direction: (EVIDENCE_DIRECTIONS as readonly unknown[]).includes(e.direction) ? e.direction as EvidenceDirection : null,
      })
    }
    if (rows.length) out.set(workId, rows)
  }
  return out
}

let cache: Promise<CandidateState> | null = null
export function loadCandidates(base: string): Promise<CandidateState> {
  if (cache) return cache
  const run = (async (): Promise<CandidateState> => {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return { status: 'ok', works: new Map() }
    const file = await fetchText(`${base.replace(/\/+$/, '')}/candidates.json`)
    if (file.kind === 'absent') return { status: 'ok', works: new Map() }
    if (file.kind === 'failed') return { status: 'failed' }
    return { status: 'ok', works: parseCandidates(JSON.parse(file.text)) }
  })().catch((): CandidateState => ({ status: 'failed' }))
  cache = run
  void run.then((r) => { if (r.status === 'failed' && cache === run) cache = null })
  return run
}

/** 候选 → 引擎比对盲复录用的形状 */
export const candidateEffect = (c: Candidate): EvidenceRowEffectInput => ({ metric: c.metric, value: c.value, ci_low: c.ci_low, ci_high: c.ci_high, n: c.n, p_value: c.p_value, higher_is_better: c.higher_is_better })

export interface ForestRow { label: string; sub: string; value: number; lo: number | null; hi: number | null; n: number | null; here: boolean; href: string }

const SVG = 'http://www.w3.org/2000/svg'
function el(name: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(SVG, name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  if (text !== undefined) e.textContent = text
  return e
}

/**
 * 候选森林图：每项研究一行，方块＝点估计（大小随样本量）、横线＝95% 区间；比值类用对数轴、竖线在 1，其余竖线在 0。
 * **不画汇总菱形**：这些数没经人核对，量表也未必可比。
 */
export function candidateForest(rows: readonly ForestRow[], metric: EvidenceEffectMetric, title: string): HTMLElement {
  const ratio = RATIO_METRICS.has(metric)
  const tf = (v: number) => (ratio ? Math.log(v) : v)
  const vals = rows.flatMap((r) => [r.value, r.lo, r.hi]).filter((v): v is number => v !== null).map(tf)
  const nul = ratio ? 0 : 0
  let min = Math.min(nul, ...vals), max = Math.max(nul, ...vals)
  if (min === max) { min -= 1; max += 1 }
  const pad = (max - min) * 0.08
  min -= pad; max += pad
  const W = 640, left = 250, right = 150, rowH = 26, top = 10
  const H = top + rows.length * rowH + 34
  const x = (v: number) => left + ((tf(v) - min) / (max - min)) * (W - left - right)
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title, class: 'cand-forest' }) as SVGSVGElement
  const zeroX = left + ((nul - min) / (max - min)) * (W - left - right)
  svg.append(el('line', { x1: zeroX, x2: zeroX, y1: top - 4, y2: top + rows.length * rowH + 4, class: 'null-line' }))
  const maxN = Math.max(1, ...rows.map((r) => r.n ?? 0))
  rows.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2
    const a = el('a', { href: r.href })
    a.append(el('text', { x: 4, y: y + 4, class: r.here ? 'lbl here' : 'lbl' }, r.label.length > 38 ? `${r.label.slice(0, 37)}…` : r.label))
    svg.append(a)
    if (r.lo !== null && r.hi !== null) svg.append(el('line', { x1: x(r.lo), x2: x(r.hi), y1: y, y2: y, class: 'ci' }))
    const s = 4 + 6 * Math.sqrt((r.n ?? maxN / 4) / maxN)
    svg.append(el('rect', { x: x(r.value) - s / 2, y: y - s / 2, width: s, height: s, class: r.here ? 'pt here' : 'pt' }))
    const fmtN = (v: number) => String(Number(v.toPrecision(3)))
    svg.append(el('text', { x: W - right + 8, y: y + 4, class: 'num' }, `${fmtN(r.value)}${r.lo !== null && r.hi !== null ? ` [${fmtN(r.lo)}, ${fmtN(r.hi)}]` : ''}`))
  })
  const axisY = top + rows.length * rowH + 14
  svg.append(el('line', { x1: left, x2: W - right, y1: axisY - 8, y2: axisY - 8, class: 'axis' }))
  svg.append(el('text', { x: zeroX, y: axisY + 8, class: 'tick', 'text-anchor': 'middle' }, ratio ? '1' : '0'))
  return h('figure', { class: 'cand-forest-fig' }, [svg as unknown as HTMLElement])
}
