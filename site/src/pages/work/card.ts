/**
 * 名片一节：书目信息；导出里没有名片时给一个「向 OpenAlex 查询」（点了才发请求）。
 * 查到的名片只记在内存里（app.ts 的 `rememberCard`），不写进草稿、不提交。
 */
import { presentWorkCard } from 'scholar-meta'
import { openalex, rememberCard } from '../../app.js'
import { button, h } from '../../dom.js'
import { gapNote, type WorkContext } from './context.js'

const triedOpenAlex = new Set<string>()

export function cardSection(ctx: WorkContext): HTMLElement {
  const { app, t, po, key, workRef, workId, card, cardSource } = ctx
  const head = h('h3', {}, [t.cardTitle, cardSource ? h('small', { class: 'muted' }, [' · ', cardSource]) : null])
  if (!card) {
    const status = h('p', { class: 'status', 'aria-live': 'polite' })
    const ask = button(t.askOpenAlex, async () => {
      ask.disabled = true
      status.textContent = t.openAlexSearching
      const r = await openalex().fetchWorkCard(workRef)
      triedOpenAlex.add(key)
      if (r.kind === 'found') { rememberCard(app, key, r.card); app.rerender(); return }
      ask.disabled = false
      status.textContent = r.kind === 'error' ? t.openAlexError : t.openAlexNotFound
    }, { class: 'primary' })
    return h('section', { class: 'card bib' }, [
      head, h('p', {}, [h('strong', {}, [t.cardNone]), ' ', h('code', {}, [workId])]), gapNote(ctx), h('p', { class: 'hint' }, [t.cardNoneHint]),
      h('p', {}, [ask]), h('small', { class: 'hint privacy' }, [t.openAlexPrivacy]), status,
    ])
  }
  const v = presentWorkCard(card, po)
  return h('section', { class: 'card bib' }, [
    head,
    h('h2', { class: 'title' }, [v.title]),
    h('p', {}, [v.meta]),
    // 引擎 0.6.0 的 venue_with_type 模板占位符与 presentWorkCard 传的键不一致（{name} / venue）：这里兜底填上刊名
    v.venue ? h('p', { class: 'muted' }, [v.venue.replace('{name}', card.venue?.name ?? '')]) : null,
    v.type_text ? h('p', {}, [v.type_text, ' ', h('small', { class: 'muted' }, [v.type_hint])]) : null,
    v.cited_text ? h('p', { class: 'muted' }, [v.cited_text]) : null,
    v.retracted_text ? h('p', { class: 'warn' }, [v.retracted_text]) : null,
    h('p', { class: 'muted' }, [h('code', {}, [workId]), card.doi ? h('a', { href: `https://doi.org/${card.doi}`, rel: 'noopener' }, [' doi.org']) : null, v.oa_url ? h('a', { href: v.oa_url, rel: 'noopener' }, [' OA']) : null]),
    v.abstract ? h('details', {}, [h('summary', {}, [t.abstractTitle]), h('p', { class: 'abstract' }, [v.abstract])]) : null,
  ])
}
