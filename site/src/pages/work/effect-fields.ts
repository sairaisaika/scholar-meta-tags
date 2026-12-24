/**
 * 盲复录的数字格子：度量、点估计、区间、样本量、p 值、哪边更好、方向。结果行的复录与候选数字的盲复录用同一份。
 * 只管把敲进来的写回这份复录草稿，再告诉调用方「改了一格」；比对与结果由调用方画。表单里的数字卡属性不同，不用它。
 */
import { EVIDENCE_DIRECTIONS, EVIDENCE_EFFECT_METRICS, type EvidenceDirection, type EvidenceEffectMetric } from 'scholar-meta'
import { field, h, input, select } from '../../dom.js'
import type { ReExtractDraft } from '../../draft.js'
import type { WorkContext } from './context.js'

export function effectFields(ctx: WorkContext, re: ReExtractDraft, edited: () => void): HTMLElement {
  const { t, m } = ctx
  const metricOpts = [{ value: '', label: t.metricUnset }, ...EVIDENCE_EFFECT_METRICS.map((x) => ({ value: x, label: m.metric[x] }))]
  const numField = (k: 'value' | 'ci_low' | 'ci_high' | 'n' | 'p_value', label: string) => field(label, input(re[k], (v) => { re[k] = v; edited() }, { inputmode: 'decimal', 'data-field': k }))
  return h('div', { class: 'grid3' }, [
    field(t.metric, select(metricOpts, re.metric, (v) => { re.metric = v as EvidenceEffectMetric | ''; edited() })),
    numField('value', t.value), numField('ci_low', t.ciLow), numField('ci_high', t.ciHigh), numField('n', t.n), numField('p_value', t.p),
    field(t.hib, select([{ value: '', label: t.hibUnset }, { value: 'true', label: t.hibTrue }, { value: 'false', label: t.hibFalse }], re.higher_is_better, (v) => { re.higher_is_better = v as 'true' | 'false' | ''; edited() })),
    field(t.direction, select([{ value: '', label: '—' }, ...EVIDENCE_DIRECTIONS.map((d) => ({ value: d, label: m.direction[d] }))], re.direction, (v) => { re.direction = v as EvidenceDirection | ''; edited() }))
  ])
}
