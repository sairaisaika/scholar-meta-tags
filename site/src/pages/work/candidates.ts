/**
 * 候选数字一节：模型从摘要读出、未经核对的数。列出来（数字缺省藏着）、能盲复录后把你抄的填进表单、同框的画成候选森林图。
 * 永不进结果行、永不汇总；看过数字的盲复录不再给「填进表单」。文件怎么取、森林图怎么画在 site/src/candidates.ts。
 */
import { matchReExtraction, type EvidenceEffectMetric } from 'scholar-meta'
import { routeWork } from '../../app.js'
import { candidateEffect, candidateForest, loadCandidates, type Candidate, type ForestRow } from '../../candidates.js'
import { config, vocabConcepts } from '../../data.js'
import { button, h, set } from '../../dom.js'
import { effectOf, kindForMetric } from '../../draft.js'
import { fmt } from '../../i18n.js'
import { inflateNeighborRow, loadNeighbors, type NeighborState } from '../../neighbors.js'
import { diffText, retrySide, type FormHandle, type WorkContext } from './context.js'
import { effectFields } from './effect-fields.js'
import { candDrafts, drafts, emptyCand, readSaved, writeSaved } from './saved.js'

/** 比对超过这么多次就等于在猜模型的数：记为看过 */
const COMPARE_LIMIT = 3

const metricName = ({ m }: WorkContext, x: EvidenceEffectMetric) => m.metric[x] ?? x
const nums = ({ t }: WorkContext, c: Candidate) => {
  const f = (v: number | null) => (v === null ? t.candNoValue : String(v))
  return [`${f(c.value)}${c.ci_low !== null ? ` [${f(c.ci_low)}, ${f(c.ci_high)}]` : ''}`, c.n !== null ? `n = ${c.n}` : null, c.p_value !== null ? `p = ${c.p_value}` : null].filter(Boolean).join(' · ')
}

export function candidatesSection(ctx: WorkContext, form: FormHandle): HTMLElement {
  const { t, workId } = ctx
  const status = h('p', { class: 'muted', 'aria-live': 'polite' }, ['…'])
  const body = h('div', { class: 'cand-body' }, [])
  void Promise.all([loadCandidates(config.exportPath), loadNeighbors(config.exportPath, workId)]).then(([cs, nb]) => {
    if (cs.status === 'failed') { status.className = 'warn'; set(status, [t.candFailed, ' ', retrySide(ctx, form, 'candidates')]); return }
    const mine = cs.works.get(workId) ?? []
    status.textContent = mine.length === 0 ? t.candNone : ''
    const items = mine.map((c, i) => candidateItem(ctx, c, i))
    const { forests, shownWorks } = candidateForests(ctx, cs.works, nb)
    const forestBox = forestDetails(ctx, cs.works, forests, shownWorks, () => { for (const item of items) item.draw() })
    body.replaceChildren(...(items.length ? [h('ul', { class: 'said cands' }, items.map((item) => item.li))] : []), ...(mine.length || forests.length ? [forestBox] : []))
  })
  return h('section', { class: 'card candidates' }, [h('h3', {}, [t.candTitle]), h('p', { class: 'hint' }, [t.candHint]), status, body])
}

/** 一条候选：说的是什么、数字（缺省藏着）、「盲复录」与「看数字」；`draw` 重画这一条 */
function candidateItem(ctx: WorkContext, c: Candidate, i: number): { li: HTMLElement; draw: () => void } {
  const { t, cands, save } = ctx
  const li = h('li', { class: 'cand', 'data-cand': String(i) })
  const draw = () => {
    const re = cands[i]
    const head = fmt(t.candLine, { outcome: c.outcome ?? '—', comparison: c.comparison ?? '—', timepoint: c.timepoint ?? '—', metric: metricName(ctx, c.metric) })
    const shown = re?.showing ?? false
    const peek = button(shown ? t.candHide : t.candShow, () => {
      const r = cands[i] ??= emptyCand()
      r.showing = !r.showing; if (r.showing) r.peeked = true
      draw()
    }, { class: 'vote', 'data-action': 'peek' })
    const start = button(t.candReExtract, () => { cands[i] ??= emptyCand(); cands[i]!.open = true; draw() }, { class: 'vote', 'data-action': 'reextract' })
    const panel = re?.open ? blindPanel(ctx, c, i, draw) : null
    set(li, [
      h('span', { class: 'chip frame-model' }, [head]), ' ',
      h('small', { class: 'cand-nums', 'data-shown': shown ? 'true' : 'false' }, [shown ? nums(ctx, c) : t.candHidden]),
      h('small', { class: 'muted block' }, [fmt(t.candModel, { id: c.model, version: c.version })]),
      re?.peeked ? h('small', { class: 'warn block' }, [t.candPeekedNote]) : null,
      h('span', { class: 'votes' }, [start, peek]),
      panel,
    ])
    save()
  }
  draw()
  return { li, draw }
}

/** 候选森林图：本篇与它的核心邻居里，同一个结局概念、同一个度量、至少两项研究 */
function candidateForests(ctx: WorkContext, works: ReadonlyMap<string, Candidate[]>, nb: NeighborState): { forests: HTMLElement[]; shownWorks: Set<string> } {
  const { app, t, locale, workId, card } = ctx
  const forests: HTMLElement[] = []
  const shownWorks = new Set<string>([workId])
  if (nb.status === 'ok' && nb.row) {
    const concepts = app.data && app.data.concepts.length > 0 ? app.data.concepts : vocabConcepts()
    const hood = inflateNeighborRow(nb.row, concepts)
    const members = [{ id: workId, title: card?.title ?? workId, here: true }, ...hood.neighbors.filter((x) => x.ring === 'core').map((x) => ({ id: x.work_id, title: x.title ?? x.work_id, here: false }))]
    const groups = new Map<string, { outcome: string; metric: EvidenceEffectMetric; rows: ForestRow[]; ids: string[] }>()
    for (const mem of members) {
      const seen = new Set<string>()
      for (const c of works.get(mem.id) ?? []) {
        if (!c.outcome_id) continue
        const k = `${c.outcome_id}\u0000${c.metric}`
        if (seen.has(k)) continue
        seen.add(k)
        const label = concepts.find((x) => x.id === c.outcome_id)
        const g = groups.get(k) ?? { outcome: label ? (label.label[locale] ?? label.label.en ?? c.outcome_id) : c.outcome_id, metric: c.metric, rows: [], ids: [] }
        g.ids.push(mem.id)
        g.rows.push({ label: mem.title, sub: [c.comparison, c.timepoint].filter(Boolean).join(' · '), value: c.value, lo: c.ci_low, hi: c.ci_high, n: c.n, here: mem.here, href: routeWork(mem.id) })
        groups.set(k, g)
      }
    }
    for (const g of groups.values()) if (g.rows.length >= 2) {
      for (const id of g.ids) shownWorks.add(id)
      const title = fmt(t.candForestTitle, { outcome: g.outcome, metric: metricName(ctx, g.metric) })
      forests.push(h('div', { class: 'cand-forest-block', 'data-studies': String(g.rows.length) }, [
        h('h5', {}, [title]), candidateForest(g.rows, g.metric, title),
        g.metric === 'md' ? h('p', { class: 'hint' }, [t.candForestMd]) : null,
      ]))
    }
  }
  return { forests, shownWorks }
}

/** 折叠着的候选森林图；打开就算看过数字 */
function forestDetails(
  ctx: WorkContext, works: ReadonlyMap<string, Candidate[]>, forests: readonly HTMLElement[], shownWorks: ReadonlySet<string>, redrawAll: () => void,
): HTMLElement {
  const { t, workId } = ctx
  const forestBox = h('details', { class: 'cand-forests' }, [
    h('summary', {}, [t.candForestToggle]),
    h('p', { class: 'hint' }, [t.candForestHint]),
    ...(forests.length ? forests : [h('p', { class: 'muted' }, [t.candForestNone])]),
  ])
  // 打开森林图就看到了数字：本篇的候选都记为看过
  forestBox.addEventListener('toggle', () => {
    if (!forestBox.open) return
    // 森林图画出了本篇与同组邻居的数：这些作品的候选都记为看过（到邻居页再盲复录时同样提示）
    for (const id of shownWorks) {
      const store = candDrafts.get(id) ?? {}
      candDrafts.set(id, store)
      ;(works.get(id) ?? []).forEach((_, j) => { (store[j] ??= emptyCand()).peeked = true })
      // 邻居的「看过」也存下：到它的页面、或刷新之后同样算数
      if (id !== workId) writeSaved(id, drafts.get(id) ?? readSaved(id).draft, store)
    }
    redrawAll()
  })
  return forestBox
}

/**
 * 候选的盲复录：你自己抄，比对只说哪些字段不同；比对后把你抄的（不是模型的）填进表单。
 * 看过数字（「看数字」、打开候选森林图、或比对超过 {COMPARE_LIMIT} 次——那等于在猜）之后不再给「填进表单」：盲复录不再是盲的。
 */
function blindPanel(ctx: WorkContext, c: Candidate, i: number, redraw: () => void): HTMLElement {
  const { app, t, draft, cands, tolerance } = ctx
  const re = cands[i]!
  // 改了任何一格：之前的比对结果作废，结果与「填进表单」一起拿掉（不重画整块，免得输入框丢焦点）
  const resultBox = h('div', { class: 'cand-result' })
  const edited = () => { re.result = null; re.filled = false; resultBox.replaceChildren() }
  const out = h('div', { class: 'reextract' })
  const compare = button(t.compare, () => {
    re.result = matchReExtraction({ effect: candidateEffect(c), direction: c.direction }, { effect: effectOf(re), direction: re.direction || null }, tolerance)
    re.compares++
    if (re.compares > COMPARE_LIMIT) re.peeked = true
    redraw()
  }, { class: 'primary', 'data-action': 'compare' })
  const fill = button(t.candFill, () => {
    // 结局、对照、时间点取这条候选的（模型读的文字，提交前请核对）；没有的清空，不留上一次填的
    draft.outcome = c.outcome ?? ''
    if (re.direction) draft.direction = re.direction
    draft.numbers = true
    draft.effect = { ...draft.effect, metric: re.metric, value: re.value, ci_low: re.ci_low, ci_high: re.ci_high, n: re.n, p_value: re.p_value, higher_is_better: re.higher_is_better }
    draft.context.comparison = c.comparison ? c.comparison.replace(/^vs\.?\s+/i, '') : ''
    draft.context.timepoint = c.timepoint ?? ''
    // 行的数据类型跟度量走（与表单里选度量时一样）
    const k = kindForMetric(re.metric)
    if (k) draft.context.kind = k
    re.filled = true
    app.rerender()
  }, { 'data-action': 'fill' })
  // 取消只清掉输入；「看过数字」的标记留着
  const cancel = button(t.cancel, () => { cands[i] = { ...emptyCand(), peeked: re.peeked }; redraw() })
  if (re.result) set(resultBox, [
    h('p', { class: re.result.match ? 'ok' : 'warn', 'data-result': re.result.match ? 'match' : 'diff' }, [re.result.match ? t.candMatchOk : fmt(t.candMatchDiff, { fields: diffText(ctx, re.result.diffs) })]),
    re.peeked ? h('p', { class: 'warn' }, [t.candNoFill]) : h('p', {}, [fill]),
    re.filled ? h('p', { class: 'ok' }, [t.candFilled]) : null,
  ])
  set(out, [
    h('h4', {}, [fmt(t.candReExtractTitle, { outcome: c.outcome ?? '—' })]),
    h('p', { class: 'hint' }, [t.candReExtractHint]),
    effectFields(ctx, re, edited),
    h('p', { class: 'row' }, [compare, cancel]),
    resultBox,
  ])
  return out
}
