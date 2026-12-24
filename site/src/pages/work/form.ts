/**
 * 表单一节：三个问题一屏（加标签、研究设计与人群场景、主结局与数字卡）。只建一次，改动写进草稿再调 `update`。
 * 交出一个把手给别的节用（填新标签、提议标签），所以页面先建它。检查与提交不在这里，在 derived.ts。
 */
import {
  EVIDENCE_DIRECTIONS, EVIDENCE_EFFECT_METRICS, TAG_MAX_LENGTH, normalizeTag, resolveConcepts,
  type EvidenceDirection, type EvidenceEffectMetric,
} from 'scholar-meta'
import { vocab } from '../../data.js'
import { button, field, h, input, radios, select, textarea } from '../../dom.js'
import { ROW_KINDS, kindForMetric } from '../../draft.js'
import { fmt } from '../../i18n.js'
import { hasSupporter } from '../../tag-ref.js'
import type { FormHandle, WorkContext } from './context.js'
import { carriedTagText } from './saved.js'

export function formSection(ctx: WorkContext): FormHandle {
  const { t } = ctx
  const { question: q1, ...tagHandle } = tagQuestion(ctx)
  const q2 = designQuestion(ctx)
  const q3 = outcomeQuestion(ctx)
  return { section: h('section', { class: 'card form' }, [h('h3', {}, [t.qTitle]), q1, q2, q3]), ...tagHandle }
}

/** 第一问：标签 */
function tagQuestion(ctx: WorkContext): Omit<FormHandle, 'section'> & { question: HTMLElement } {
  const { app, t, m, work, workId, draft, proposeDraws, update } = ctx
  const tagList = h('ul', { class: 'newtags' })
  const tagLive = h('small', { class: 'hint block', 'aria-live': 'polite' })
  const facetWords = new Set(Object.values(vocab.facets).flatMap((f) => f.values).map((v) => normalizeTag(v)).filter(Boolean))
  const drawTags = () => {
    tagList.replaceChildren(...draft.newTags.map((raw, i) => h('li', {}, [
      h('span', { class: 'chip new' }, [raw, ' ', h('small', { class: 'state' }, [`· ${normalizeTag(raw) ?? '?'}`])]),
      button(t.remove, () => { draft.newTags.splice(i, 1); drawTags(); update() }, { class: 'vote' }),
    ])))
    for (const d of proposeDraws) d()
  }
  const live = (raw: string) => {
    const key = normalizeTag(raw)
    if (!raw.trim()) { tagLive.replaceChildren(); return }
    // 归一不出键有两种原因，分开说：太长，或去掉符号之后什么都不剩
    if (!key) { tagLive.textContent = raw.trim().length > TAG_MAX_LENGTH ? fmt(t.tagTooLong, { max: TAG_MAX_LENGTH }) : t.tagInvalid; return }
    const n = app.data?.tags.get(key)?.works.size ?? 0
    const parts = [fmt(t.normalisedAs, { key }), n > 0 ? fmt(t.sameKeyCount, { n }) : t.sameKeyNone]
    // 这篇已经带着这个标签（任何状态，含待定）：说出来，免得不知情地再加一条
    const mine = work?.tags.find((x) => (normalizeTag(x.tag_key) ?? x.tag_key) === key)
    const minePending = !mine && (work?.pending ?? []).some((d) => d.subject === `tag:${key}` && hasSupporter(d))
    if (mine || minePending) parts.push(fmt(t.tagAlreadyOnWork, { state: mine ? m.workTagState[mine.state] : m.communityState.pending }))
    const words = key.split(' ').filter((w) => facetWords.has(w) || facetWords.has(w.replace(/-/g, '_')))
    if (facetWords.has(key) || facetWords.has(key.replace(/ /g, '_'))) parts.push(fmt(t.facetWord, { word: raw.trim() }))
    else if (words.length) parts.push(fmt(t.facetWord, { word: words[0]! }))
    tagLive.textContent = parts.join(' · ')
  }
  // 「再取一次」之前敲了一半的标签：接着放回输入框，下面的提示也跟着写出来
  const carried = carriedTagText.get(workId) ?? ''
  carriedTagText.delete(workId)
  const tagBox = input(carried, live, { placeholder: t.newTagPlaceholder, 'aria-label': t.newTag, 'data-focus': 'newtag' })
  if (carried) live(carried)
  const add = () => {
    const raw = tagBox.value.trim()
    const key = normalizeTag(raw)
    if (!key) return
    if (!draft.newTags.some((x) => normalizeTag(x) === key)) draft.newTags.push(raw)
    tagBox.value = ''; live(''); drawTags(); update()
  }
  const proposeTag = (raw: string) => {
    const key = normalizeTag(raw)
    if (!key) return
    const at = draft.newTags.findIndex((x) => normalizeTag(x) === key)
    if (at >= 0) draft.newTags.splice(at, 1)
    else draft.newTags.push(raw.trim())
    drawTags(); update()
  }
  tagBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add() } })
  drawTags()
  const question = h('fieldset', { class: 'q' }, [
    h('legend', {}, [t.q1]), h('p', { class: 'hint' }, [t.q1Hint]),
    tagList,
    h('div', { class: 'row' }, [tagBox, button(t.addTag, add)]),
    tagLive,
  ])
  const fillTag = (raw: string) => { tagBox.value = raw; tagBox.dispatchEvent(new Event('input')); tagBox.focus() }
  return { question, tagText: () => tagBox.value, fillTag, proposeTag }
}

/** 第二问：研究设计（不预选）+ 出处；人群、场景等分面折叠着 */
function designQuestion(ctx: WorkContext): HTMLElement {
  const { t, tr, m, locale, draft, update } = ctx
  const designValues = vocab.facets.design?.values ?? []
  const locatorBox = h('div', { class: 'locator' })
  const drawLocator = () => locatorBox.replaceChildren(...(draft.design ? [
    field(t.designLocator, input(draft.designLocator, (v) => { draft.designLocator = v; update() }, { placeholder: t.locatorPlaceholder, required: true })),
    button(t.voteClear, () => { draft.design = null; draft.designLocator = ''; drawDesign(); drawLocator(); update() }, { class: 'vote' }),
  ] : []))
  const designBox = h('div', {})
  const drawDesign = () => designBox.replaceChildren(radios('design', designValues.map((v) => ({
    value: v, label: m.studyDesign[v as keyof typeof m.studyDesign] ?? v, hint: m.studyDesignMeaning[v as keyof typeof m.studyDesignMeaning] ?? null,
  })), draft.design, (v) => { draft.design = v; drawLocator(); update() }))
  drawDesign(); drawLocator()
  const otherFacets = Object.entries(vocab.facets).filter(([k]) => k !== 'design').map(([k, f]) => field(
    f.label[locale] ?? f.label.en ?? k,
    // 选项用界面语言写（页面词典里的 `fv_<值>`）；词表新加的值还没有译名时，退回值本身
    select([{ value: '', label: t.facetUnset }, ...f.values.map((v) => ({ value: v, label: tr[`fv_${v}`] ?? v.replace(/_/g, ' ') }))], draft.facets[k] ?? '', (v) => { draft.facets[k] = v || null; update() }),
  ))
  return h('fieldset', { class: 'q' }, [
    h('legend', {}, [t.q2]), h('p', { class: 'hint' }, [t.q2Hint]),
    designBox, locatorBox,
    h('details', { class: 'more' }, [h('summary', {}, [t.moreFacets]), h('div', { class: 'grid3' }, otherFacets)]),
  ])
}

/** 第三问：主结局偏向哪边 + 折叠的数字卡 */
function outcomeQuestion(ctx: WorkContext): HTMLElement {
  const { t, m, draft, concepts, update } = ctx
  const hibHint = h('small', { class: 'hint block' })
  const drawHibHint = () => {
    const ids = resolveConcepts({ outcome: draft.outcome }, concepts)
    const c = ids.outcome ? concepts.find((x) => x.id === ids.outcome) : null
    const def = c?.default_higher_is_better
    hibHint.textContent = def === true || def === false ? fmt(t.hibDefault, { v: def ? t.hibTrue : t.hibFalse }) : ''
    if (c?.default_kind && !draft.context.kind) { draft.context.kind = c.default_kind; kindSel.value = c.default_kind }
  }
  const outcomeBox = input(draft.outcome, (v) => { draft.outcome = v; drawHibHint(); update() }, { placeholder: t.outcomePlaceholder, required: true, 'data-focus': 'outcome' })
  const directionBox = radios('direction', EVIDENCE_DIRECTIONS.map((d) => ({ value: d, label: m.direction[d] })), draft.direction || null, (v) => { draft.direction = v as EvidenceDirection; update() })
  const locator = input(draft.locator, (v) => { draft.locator = v; update() }, { placeholder: t.locatorPlaceholder })
  const quote = textarea(draft.quote, (v) => { draft.quote = v.slice(0, 300); update() }, { maxlength: 300, rows: 2 })

  const metricSel = select([{ value: '', label: t.metricUnset }, ...EVIDENCE_EFFECT_METRICS.map((x) => ({ value: x, label: m.metric[x] }))], draft.effect.metric, (v) => {
    draft.effect.metric = v as EvidenceEffectMetric | ''
    const k = kindForMetric(draft.effect.metric)
    if (k) { draft.context.kind = k; kindSel.value = k }
    update()
  })
  const kindSel = select([{ value: '', label: '—' }, ...ROW_KINDS.map((k) => ({ value: k, label: k }))], draft.context.kind, (v) => { draft.context.kind = v as typeof draft.context.kind; update() })
  const numField = (k: 'value' | 'ci_low' | 'ci_high' | 'n' | 'p_value', label: string) => field(label, input(draft.effect[k], (v) => { draft.effect[k] = v; update() }, { inputmode: 'decimal' }))
  const ctxField = (k: 'comparison' | 'population' | 'timepoint' | 'unit' | 'analysis', label: string, placeholder?: string) =>
    field(label, input(draft.context[k], (v) => { draft.context[k] = v; update() }, { placeholder: placeholder ?? null }))
  const numbers = h('details', { class: 'more numbers', open: draft.numbers }, [
    h('summary', {}, [t.numbersToggle]),
    h('p', { class: 'hint' }, [t.numbersHint]),
    h('div', { class: 'grid3' }, [
      field(t.metric, metricSel), numField('value', t.value), numField('ci_low', t.ciLow), numField('ci_high', t.ciHigh), numField('n', t.n), numField('p_value', t.p),
    ]),
    field(t.hib, radios('hib', [{ value: 'true', label: t.hibTrue }, { value: 'false', label: t.hibFalse }], draft.effect.higher_is_better || null, (v) => { draft.effect.higher_is_better = v as 'true' | 'false'; update() })),
    hibHint,
    field(t.hibReason, input(draft.effect.hibReason, (v) => { draft.effect.hibReason = v; update() })),
    h('div', { class: 'grid3' }, [
      ctxField('comparison', t.comparison, t.comparisonPlaceholder), ctxField('population', t.population, t.populationPlaceholder), ctxField('timepoint', t.timepoint, t.timepointPlaceholder),
      ctxField('unit', t.unit), ctxField('analysis', t.analysis), field(t.kind, kindSel),
    ]),
  ])
  numbers.addEventListener('toggle', () => { draft.numbers = numbers.open; update() })
  drawHibHint()
  return h('fieldset', { class: 'q' }, [
    h('legend', {}, [t.q3]), h('p', { class: 'hint' }, [t.q3Hint]),
    field(t.outcome, outcomeBox),
    field(t.direction, directionBox),
    field(t.rowLocator, locator),
    field(t.quote, quote),
    numbers,
  ])
}
