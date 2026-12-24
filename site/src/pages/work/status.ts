/**
 * 「这篇现在被说成什么」一节：社区对标签、分面、结果行的裁决与待定，各带投票；结果行另带盲复录。
 * 裁决怎么算是引擎的事；这里只摆出来，把立场与复录写进草稿。
 */
import { matchReExtraction, presentCommunityWork, type CommunityDecisionView, type EvidenceCommunityWork } from 'scholar-meta'
import { button, h, input, set } from '../../dom.js'
import { effectOf, emptyReExtract } from '../../draft.js'
import { fmt } from '../../i18n.js'
import { diffText, gapNote, type WorkContext } from './context.js'
import { effectFields } from './effect-fields.js'
import { voteGroup } from './votes.js'

const stateChip = ({ m }: WorkContext, state: string, text: string) => h('span', { class: `chip ${state}` }, [text, ' ', h('small', { class: 'state' }, [`· ${(m.communityState as Record<string, string>)[state] ?? (m.workTagState as Record<string, string>)[state] ?? state}`])])
const decisionLine = (d: CommunityDecisionView) => h('small', { class: 'muted block' }, [[d.text, d.quorum_text, d.verification_text, d.re_extractions_text, ...d.issues_text, d.reasons_text].filter(Boolean).join(' · ')])

export function statusSection(ctx: WorkContext): HTMLElement {
  const { t, po, work } = ctx
  if (!work) return h('section', { class: 'card status-card' }, [h('h3', {}, [t.statusTitle]), gapNote(ctx) ?? h('p', { class: 'muted' }, [t.statusNone])])
  const cw = presentCommunityWork(work, po)
  const tagRows = cw.tags.map((x) => h('li', {}, [stateChip(ctx, x.state, x.label), h('small', { class: 'muted block' }, [[x.text, x.support_text, x.quorum_text].filter(Boolean).join(' · ')]), voteGroup(ctx, `tag:${x.tag_key}`)]))
  // 待定的结果行不在这里写值（盲复录：原值缺省不显示）
  const pendingRows = cw.pending.map((d) => h('li', {}, [stateChip(ctx, d.state, d.subject.startsWith('row:') ? d.subject : d.value ?? d.subject), h('small', { class: 'muted block' }, [`${d.kind_text} · ${d.subject}`]), decisionLine(d), voteGroup(ctx, d.subject)]))
  const facetRows = cw.facets.map((f) => h('li', {}, [stateChip(ctx, f.decision.state, f.text), f.locators.length ? h('small', { class: 'muted block' }, [f.locators.join(' · ')]) : null, decisionLine(f.decision), voteGroup(ctx, `facet:${f.facet}`)]))
  const rowRows = cw.rows.map((r) => rowItem(ctx, work, r))
  const empty = tagRows.length + pendingRows.length + facetRows.length + rowRows.length === 0
  return h('section', { class: 'card status-card' }, [
    h('h3', {}, [t.statusTitle]),
    empty ? h('p', { class: 'muted' }, [t.statusNone]) : null,
    tagRows.length ? h('h4', {}, [t.tagsTitle]) : null, tagRows.length ? h('ul', { class: 'said' }, tagRows) : null,
    facetRows.length ? h('h4', {}, [t.facetsTitle]) : null, facetRows.length ? h('ul', { class: 'said' }, facetRows) : null,
    rowRows.length ? h('h4', {}, [t.rowsTitle]) : null, rowRows.length ? h('ul', { class: 'said' }, rowRows) : null,
    pendingRows.length ? h('h4', {}, [t.pendingTitle]) : null, pendingRows.length ? h('ul', { class: 'said' }, pendingRows) : null,
    cw.unsure > 0 ? h('p', { class: 'muted' }, [fmt(t.unsureCount, { n: cw.unsure })]) : null,
  ])
}

/**
 * 一条结果行：裁决 + 「复录」（认可数字必须盲复录，所以这里不给裸的 ✓）。
 * 原值（数字与方向）缺省不显示——复录表单就在这一行下面，露着就不是盲的了。只写结局、比较、时点与出处，够人回原文找到这一行。
 * 「显示原值」在这一行上和复录面板里各有一个，是同一个开关：点开过就记进 `draft.rowsSeen`，之后对这一行的复录一律 peeked。
 */
function rowItem(ctx: WorkContext, w: EvidenceCommunityWork, r: { row_id: string; text: string; decision: CommunityDecisionView }): HTMLElement {
  const { t, draft, tolerance, update } = ctx
  const original = w.rows.find((x) => x.row_id === r.row_id)!
  const panel = h('div', { class: 'reextract' })
  const at = original.input.context
  const face = h('span', { class: 'row-face' })
  const toggleShown = (from: 'row' | 'panel') => {
    if (draft.rowsShown[r.row_id]) delete draft.rowsShown[r.row_id]
    else { draft.rowsShown[r.row_id] = true; draft.rowsSeen[r.row_id] = true }
    drawFace(); drawPanel(); update()
    // 重画换掉了按钮：把键盘焦点放回刚按的那一个（再按一次就能藏回去）
    ;((from === 'row' ? face : panel).querySelector(`button[data-action="${from === 'row' ? 'show-row' : 'show-row-panel'}"]`) as HTMLButtonElement | null)?.focus()
  }
  const drawFace = () => {
    const shown = draft.rowsShown[r.row_id] === true
    set(face, [
      stateChip(ctx, r.decision.state, shown ? `${r.row_id} · ${r.text}` : fmt(t.rowBare, { row: r.row_id, outcome: at.outcome, comparison: at.comparison, timepoint: at.timepoint, locator: at.locator })),
      shown ? null : h('small', { class: 'row-hidden', 'data-shown': 'false' }, [' ', t.rowValuesHidden]), ' ',
      button(shown ? t.hideOriginal : t.showOriginal, () => toggleShown('row'), { class: 'vote', 'data-action': 'show-row', 'aria-pressed': shown ? 'true' : 'false' }),
    ])
  }
  const drawPanel = () => {
    const re = draft.reExtract[r.row_id]
    if (!re) { panel.replaceChildren(); return }
    const resultBox = h('div', { class: 'reextract-result', 'aria-live': 'polite' })
    const drawResult = () => set(resultBox, [re.result ? h('p', { class: re.result.match ? 'ok' : 'warn' }, [re.result.match ? t.matchOk : fmt(t.matchDiff, { fields: diffText(ctx, re.result.diffs) })]) : null])
    // 改了任何一格：之前的比对结果作废，只清掉结果那一小块（不重画整个面板——重画会换掉输入框，键盘敲到一半焦点就丢了），
    // 再重算要提交的内容并存草稿（比对一致之后又改了数，那条认可不能还留在要提交的内容里）
    const edited = () => { re.result = null; drawResult(); update() }
    const compare = button(t.compare, () => {
      re.result = matchReExtraction({ effect: original.input.effect, direction: original.input.direction }, { effect: effectOf(re), direction: re.direction || null }, tolerance)
      drawResult(); update()
    }, { class: 'primary' })
    const shown = draft.rowsShown[r.row_id] === true
    const peek = button(shown ? t.hideOriginal : t.showOriginal, () => toggleShown('panel'), { 'data-action': 'show-row-panel', 'aria-pressed': shown ? 'true' : 'false' })
    const cancel = button(t.cancel, () => { delete draft.reExtract[r.row_id]; drawPanel(); update() })
    drawResult()
    set(panel, [
      h('h4', {}, [fmt(t.reExtractTitle, { row: r.row_id })]),
      h('p', { class: 'hint' }, [t.reExtractHint]),
      shown ? h('p', { class: 'original' }, [r.text]) : null,
      re.peeked || draft.rowsSeen[r.row_id] ? h('p', { class: 'warn' }, [t.peeked]) : null,
      effectFields(ctx, re, edited),
      h('p', { class: 'row' }, [compare, peek, cancel]),
      resultBox,
    ])
  }
  // 打开复录也存一次草稿：填了数还没比对就刷新，面板与填的数都还在
  const start = button(t.reExtract, () => { if (!draft.reExtract[r.row_id]) draft.reExtract[r.row_id] = emptyReExtract(); drawPanel(); update() }, { class: 'vote' })
  const votes = h('span', { class: 'votes', role: 'group' })
  const drawVotes = () => {
    const cur = draft.votes[`row:${r.row_id}`]
    const mk = (op: 'dispute' | 'unsure', label: string) => button(label, () => {
      if (cur?.op === op) delete draft.votes[`row:${r.row_id}`]
      else draft.votes[`row:${r.row_id}`] = { op, reason: cur?.reason ?? '' }
      drawVotes(); update()
    }, { class: 'vote', 'aria-pressed': cur?.op === op ? 'true' : 'false' })
    votes.replaceChildren(start, mk('dispute', t.voteDispute), mk('unsure', t.voteUnsure))
    if (cur?.op === 'dispute') votes.append(input(cur.reason, (v) => { cur.reason = v; update() }, { placeholder: t.disputeReason, 'aria-label': t.disputeReason, class: 'reason' }))
  }
  drawVotes()
  drawFace()
  drawPanel()
  return h('li', {}, [face, decisionLine(r.decision), votes, panel])
}
