/**
 * 派生面板：检查、预览、提交三块，照草稿现算，算出来的东西不留。每次草稿变了由上下文的 `update` 重算一遍，
 * 算完顺手把草稿存进这个标签页（调上下文的 `save`）：表单与投票改完只调 `update`，存草稿靠的就是这一步。
 * 草稿怎么变成断言条目与 issue 链接在 draft.ts，不在这里。
 */
import {
  buildSynthesisTable, describeLadderGap, normalizeTag, pickEvidenceView, presentFrameChange, presentIntakeIssues, presentLadderGap, previewFrameChange, summarizeFrames,
  type EvidenceDirection, type EvidenceEffectMetric, type EvidenceIntakeIssueCode, type EvidenceRecord, type SynthesisContext,
} from 'scholar-meta'
import { policyFile, scopeByTags, tagKeysOf, tagKeysOfRecord } from '../../data.js'
import { button, h, set } from '../../dom.js'
import { buildItems, effectOf, formIssues, issueLink, previewRow, summaryOf, type Item } from '../../draft.js'
import { fmt } from '../../i18n.js'
import type { WorkData } from './context.js'

/** 每个 issue 最多几条断言（config/smt.config.json 的 abuse.max_assertions_per_issue，规则页上列着同一个数）；读不到就不拦 */
const maxItemsPerIssue = (): number | null => {
  const n = (policyFile as { abuse?: { max_assertions_per_issue?: unknown } }).abuse?.max_assertions_per_issue
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

export function derivedPanels(ctx: WorkData): { issuesBox: HTMLElement; previewBox: HTMLElement; submitBox: HTMLElement; update: () => void } {
  const { t, tr, m, po, draft, workId, card, rowId, concepts, gap, save } = ctx
  const issuesBox = h('div', { class: 'card issues', 'aria-live': 'polite' })
  const previewBox = h('div', { class: 'card preview', 'aria-live': 'polite' })
  const submitBox = h('div', { class: 'card submit' })

  function update() {
    const preview = previewRow(draft, workId, card, rowId, concepts)
    const issues = formIssues(draft, t)
    // 这一篇不在取到的导出里、导出又没取全：已有哪些结果行不知道，`rowId` 只是按「一行都没有」算的，新抄的一行可能撞号——先不让提交
    if (gap !== null && (draft.outcome.trim() || draft.direction || (draft.numbers && effectOf(draft.effect)))) {
      issues.push({ field: 'row', text: gap === 'loading' ? t.rowNeedsExportLoading : t.rowNeedsExport })
    }
    // 引擎验形的问题：词典里有的走 presentIntakeIssues，其余三个是 intakeOutcomeRows 自己的码
    const engineCodes = preview?.codes ?? []
    const known = engineCodes.filter((c): c is EvidenceIntakeIssueCode => c in m.intake)
    const engineTexts = [
      ...presentIntakeIssues(known.map((code) => ({ code, field: `row:${rowId}`, action: 'flagged' as const })), po).map((i) => i.text),
      ...engineCodes.filter((c) => !(c in m.intake)).map((c) => tr[`issue_${c}`] ?? c),
    ]
    const conflict = preview?.derivedDirection && draft.direction && draft.direction !== preview.derivedDirection
      ? fmt(t.directionConflict, { derived: m.direction[preview.derivedDirection] }) : null
    // 引擎验形有任何问题的行，入库时整行被拒（scripts/lib/intake-core.ts 的 checkRow）：引擎的句子有的写「已忽略」，
    // 那是引擎自己的处理；在这个平台上是整行不收——明说，并先拦住，不让人提交了才知道
    const rowRejected = engineTexts.length > 0
    const items = buildItems(draft, rowId, t)
    const max = maxItemsPerIssue()
    if (max !== null && items.length > max) issues.push({ field: 'limit', text: fmt(t.tooManyItems, { n: items.length, max }) })
    const all = [...issues.map((i) => i.text), ...engineTexts, ...(rowRejected ? [t.rowRejected] : []), ...(conflict ? [conflict] : [])]
    issuesBox.replaceChildren(
      h('h3', {}, [t.issuesTitle]),
      all.length === 0 ? h('p', { class: 'ok' }, [t.noIssues]) : h('ul', { class: 'issue-list' }, all.map((x) => h('li', {}, [x]))),
    )
    renderPreview(ctx, previewBox, preview?.record ?? null, preview?.context ?? null, preview?.conceptIds ?? {})
    renderSubmit(ctx, submitBox, items, issues.length > 0 || rowRejected)
    save()
  }
  return { issuesBox, previewBox, submitBox, update }
}

function renderPreview(
  ctx: WorkData, previewBox: HTMLElement, record: EvidenceRecord | null, context: SynthesisContext | null, conceptIds: Partial<Record<string, string>>,
) {
  const { app, t, m, locale, po, work, draft, concepts } = ctx
  const scopeKeys = [...tagKeysOf(work), ...draft.newTags.map((x) => normalizeTag(x)).filter((x): x is string => !!x)]
  const scope = app.data ? scopeByTags(app.data, scopeKeys) : { records: [] as EvidenceRecord[], contexts: [] as SynthesisContext[], scoped: false }
  const current = pickEvidenceView(scope.records)
  const gap = presentLadderGap(describeLadderGap(scope.records, record), { usable: current.usable, total: current.total }, po)
  const scopeText = scope.scoped ? fmt(t.ladderScopeTag, { tags: scopeKeys.join(', '), n: scope.records.length }) : fmt(t.ladderScopeAll, { n: scope.records.length })
  const frames: Node[] = []
  if (record && context) {
    const meta = { concepts, locale, tagsOf: (id: string) => (id === record.id ? scopeKeys : app.data ? tagKeysOfRecord(app.data, id) : []) }
    const before = summarizeFrames(buildSynthesisTable(scope.records, scope.contexts), meta)
    const after = summarizeFrames(buildSynthesisTable([...scope.records, record], [...scope.contexts, context]), meta)
    const changes = presentFrameChange(previewFrameChange(before, after), po).filter((c) => c.changed.length > 0)
    frames.push(changes.length === 0 ? h('p', { class: 'muted' }, [t.framesUnchanged]) : h('ul', { class: 'frames' }, changes.map((c) => h('li', {}, [c.text]))))
    const labels = Object.values(conceptIds).map((id) => { const c = concepts.find((x) => x.id === id); return c ? (c.label[locale] ?? c.label.en ?? id) : id })
    if (labels.length) frames.push(h('p', { class: 'muted' }, [fmt(t.conceptResolved, { list: labels.join(', ') })]))
  } else frames.push(h('p', { class: 'muted' }, [t.framesNone]))
  set(previewBox, [
    h('h3', {}, [t.previewTitle]),
    h('p', { class: 'pending-first' }, [h('strong', {}, [t.pendingFirst]), ' ', m.text.community_pending_hint]),
    h('p', {}, [gap.current_text]),
    gap.with_draft_text ? h('p', {}, [gap.with_draft_text]) : null,
    h('p', {}, [gap.next_text]),
    gap.pooling_text ? h('p', {}, [gap.pooling_text]) : null,
    h('small', { class: 'muted' }, [scopeText]),
    h('h4', {}, [t.framesTitle]),
    ...frames,
    h('p', { class: 'hint' }, [t.synthesisNote]),
  ])
}

function renderSubmit(ctx: WorkData, submitBox: HTMLElement, items: Item[], blocked: boolean) {
  const { t, m, workId, card } = ctx
  if (items.length === 0) { submitBox.replaceChildren(h('h3', {}, [t.submitTitle]), h('p', { class: 'muted' }, [t.submitEmpty])); return }
  const payload = { form: 'annotate/1' as const, work_id: workId, items }
  const summary = summaryOf(items, {
    design: (v) => m.studyDesign[v as keyof typeof m.studyDesign] ?? v,
    direction: (v) => m.direction[v as EvidenceDirection] ?? v,
    metric: (v) => m.metric[v as EvidenceEffectMetric] ?? v,
  })
  const link = issueLink(payload, card?.title ?? workId, summary)
  const status = h('p', { class: 'status', 'aria-live': 'polite' })
  const go = button(t.submitButton, async () => {
    if (link.tooLong) {
      try { await navigator.clipboard.writeText(link.json); status.textContent = t.copyFallback } catch { status.textContent = t.copyFailed }
    }
    window.open(link.url, '_blank', 'noopener')
  }, { class: 'primary', disabled: blocked })
  submitBox.replaceChildren(
    h('h3', {}, [t.submitTitle, ' ', h('small', { class: 'muted' }, [fmt(t.submitCount, { n: items.length })])]),
    h('p', {}, [go]),
    h('small', { class: 'hint' }, [t.submitNote]),
    status,
    h('details', {}, [h('summary', {}, [t.summaryLabel]), h('p', {}, [summary])]),
    h('details', {}, [h('summary', {}, [t.payloadLabel]), h('textarea', { readonly: true, rows: 8, class: 'json' }, [JSON.stringify(payload, null, 2)])]),
  )
}
