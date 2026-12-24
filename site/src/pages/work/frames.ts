/**
 * 研究框架与同议题一节：四组框架标签（可投票或提成你的标签）、同议题的研究、干预 × 结局的地图。
 * 都是引擎算的，只圈研究、不合并数字；数据来自两份旁路文件，没取到就如实说。
 */
import { normalizeTag, presentFrameNeighborhood } from 'scholar-meta'
import { routeWork } from '../../app.js'
import { config, loadSuggestions, vocabConcepts } from '../../data.js'
import { button, h, set } from '../../dom.js'
import { inflateNeighborRow, loadNeighbors } from '../../neighbors.js'
import { retrySide, type FormHandle, type WorkContext } from './context.js'
import { voteGroup } from './votes.js'

export function studyFramesSection(ctx: WorkContext, form: FormHandle): HTMLElement {
  const { app, t, locale, work, workId, draft, proposeDraws } = ctx
  // 读屏只播报状态行，不把整节读一遍
  const status = h('p', { class: 'muted', 'aria-live': 'polite' }, ['…'])
  const body = h('div', { class: 'frames-body' }, [])
  void Promise.all([loadNeighbors(config.exportPath, workId), loadSuggestions(config.exportPath, workId)]).then(([state, sugg]) => {
    // 打标签器的建议在账本里有对应条目，可以直接投票；名片关键词带来的建议账本里没有，只能由你提成标签
    const inLedger = new Set([
      ...(sugg.status === 'ok' ? sugg.models.flatMap((mo) => mo.tags.map((x) => normalizeTag(x.tag_key) ?? x.tag_key)) : []),
      // 这篇上任何状态的标签（成立、不成立、争议、待定）都已有人或模型提出过，可以直接评议
      ...(work?.tags ?? []).map((x) => normalizeTag(x.tag_key) ?? x.tag_key),
      ...(work?.pending ?? []).map((d) => d.subject).filter((s) => s.startsWith('tag:')).map((s) => s.slice(4)),
    ])
    const suggestionsFailed = sugg.status === 'failed'
    if (state.status === 'failed') { status.className = 'warn'; set(status, [t.studyFramesFailed, ' ', retrySide(ctx, form, 'frames')]); return }
    if (!state.row) { status.textContent = t.studyFramesNone; return }
    status.textContent = ''
    const concepts = app.data && app.data.concepts.length > 0 ? app.data.concepts : vocabConcepts()
    const v = presentFrameNeighborhood(inflateNeighborRow(state.row, concepts), { locale })
    const chip = (c: { label: string; source: 'community' | 'model'; source_text: string }) => {
      const key = normalizeTag(c.label) ?? ''
      const face = h('span', { class: c.source === 'model' ? 'chip frame-model' : 'chip present', title: c.source_text }, [c.label])
      // 社区确认的、账本里已有的：认可 / 不认可 / 不确定（与右侧同一份草稿，两处联动）
      if (c.source === 'community' || inLedger.has(key)) return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'vote' }, [face, voteGroup(ctx, `tag:${key}`, c.label)])
      // 建议没取到：分不清哪些在账本里，先不给操作，免得把对已有建议的认可误做成新的提出
      if (suggestionsFailed) return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'none' }, [face])
      // 只来自名片关键词的：只能由你提成标签（再点一次拿掉）
      const btn = button(t.studyFramesPropose, () => form.proposeTag(c.label), { class: 'vote', title: t.studyFramesAddTitle, 'aria-label': `${t.studyFramesAddTitle}: ${c.label}` })
      const sync = () => btn.setAttribute('aria-pressed', draft.newTags.some((x) => normalizeTag(x) === key) ? 'true' : 'false')
      proposeDraws.add(sync); sync()
      return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'propose' }, [face, btn])
    }
    const groups = v.groups.map((g) => h('div', { class: 'frame-group', 'data-slot': g.slot }, [h('h4', {}, [g.title]), g.chips.length ? h('p', { class: 'chips' }, g.chips.map(chip)) : h('p', { class: 'muted' }, ['—'])]))
    const rings = v.rings.filter((r) => r.items.length > 0).map((r) => h('div', { class: 'frame-ring', 'data-ring': r.ring }, [
      h('h4', {}, [r.label]), h('p', { class: 'hint' }, [r.help]),
      h('ul', {}, r.items.map((i) => h('li', {}, [
        h('a', { href: routeWork(i.work_id) }, [i.title ?? i.work_id]), ' ', h('small', { class: 'muted' }, [`${i.year ?? '—'} · ${i.primary_text}`]),
        h('br', {}), h('small', { class: 'hint' }, [[...i.slot_texts, ...(i.unknown_text ? [i.unknown_text] : [])].join(' · ')]),
      ]))),
    ]))
    // 全零的行列不画：相近圈里只标了干预、没标结局的研究会带进空行
    const rowsKept = v.map.interventions.map((_, i) => i).filter((i) => v.map.cells[i]!.some((n) => n > 0))
    const colsKept = v.map.outcomes.map((_, j) => j).filter((j) => v.map.cells.some((row) => (row[j] ?? 0) > 0))
    const map = v.map.empty_text || rowsKept.length === 0 ? h('p', { class: 'muted' }, [v.map.empty_text ?? t.studyFramesMapEmpty]) : h('div', { class: 'scroll frame-map-box', tabindex: 0, role: 'region', 'aria-label': v.map.title }, [h('table', { class: 'frame-map' }, [
      // 表宽过屏幕时在自己的框里横向滚动，不把整页撑开
      h('caption', {}, [v.map.title]),
      h('tr', {}, [h('th', {}, ['']), ...colsKept.map((j) => h('th', { scope: 'col' }, [v.map.outcomes[j]!]))]),
      ...rowsKept.map((i) => h('tr', {}, [h('th', { scope: 'row' }, [v.map.interventions[i]!]), ...colsKept.map((j) => h('td', {}, [v.map.cells[i]![j] ? String(v.map.cells[i]![j]) : '']))])),
    ])])
    body.replaceChildren(
      ...(suggestionsFailed ? [h('p', { class: 'warn' }, [t.studyFramesSuggestionsFailed, ' ', retrySide(ctx, form, 'frames')])] : []),
      h('div', { class: 'frame-groups' }, groups),
      ...(v.other.length ? [h('p', { class: 'hint' }, [t.studyFramesOther]), h('p', { class: 'chips' }, v.other.map(chip))] : []),
      h('p', {}, [v.design_text]),
      ...v.caveat_texts.map((c) => h('p', { class: 'warn small' }, [c])),
      h('h4', {}, [t.studyFramesSame]), h('p', {}, [v.counts_text]),
      ...(rings.length ? rings : [h('p', { class: 'muted' }, [t.studyFramesNoNeighbors])]),
      ...(v.truncated_text ? [h('p', { class: 'muted' }, [v.truncated_text])] : []),
      map, h('p', {}, [v.queue_text]), h('p', { class: 'hint' }, [v.note_text]),
    )
  })
  return h('section', { class: 'card frames' }, [h('h3', {}, [t.studyFramesTitle]), h('p', { class: 'hint' }, [t.studyFramesHint]), status, body])
}
