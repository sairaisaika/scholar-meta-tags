/**
 * 模型建议一节（灰底、不预选）：账本里的模型建议标明「不计票」，另列外部源的分类与关键词。
 * 点一下只把字填进表单的输入框，不替你加入，更不算票。
 */
import { normalizeTag } from 'scholar-meta'
import { config, loadSuggestions } from '../../data.js'
import { button, h } from '../../dom.js'
import { fmt } from '../../i18n.js'
import { retrySide, type FormHandle, type WorkContext } from './context.js'

export function modelSection(ctx: WorkContext, form: FormHandle): HTMLElement {
  const { t, card, workId } = ctx
  const items = card ? [...card.topics.map((x) => x.display_name), ...card.keywords, ...card.mesh] : []
  const seen = new Set<string>()
  const chips = items.filter((x) => { const k = normalizeTag(x); if (!k || seen.has(k)) return false; seen.add(k); return true })
    .map((x) => button(x, () => form.fillTag(x), { class: 'chip model' }))
  // 账本里的模型建议（导出的旁路文件）：异步取这一篇所在的那一片；标明「不计票」，点一下只填输入框
  const ledger = h('div', { class: 'ledger-suggestions', 'aria-live': 'polite' }, [h('p', { class: 'muted' }, ['…'])])
  void loadSuggestions(config.exportPath, workId).then((state) => {
    if (state.status === 'failed') { ledger.replaceChildren(h('p', { class: 'warn' }, [t.modelLedgerFailed, ' ', retrySide(ctx, form, 'model')])); return }
    const models = state.models
    if (models.length === 0) { ledger.replaceChildren(h('p', { class: 'muted' }, [t.modelLedgerNone])); return }
    ledger.replaceChildren(...models.flatMap((mo) => [
      h('p', { class: 'hint model-line' }, [fmt(t.modelLedgerLine, { id: mo.id, version: mo.version ? fmt(t.modelLedgerVersion, { v: mo.version }) : '', n: mo.tags.length })]),
      h('p', { class: 'chips' }, mo.tags.map((x) => {
        const b = button(x.label, () => form.fillTag(x.label), { class: 'chip model', 'data-model': mo.id })
        if (x.confidence !== null) b.append(' ', h('small', { class: 'state' }, [`${Math.round(x.confidence * 100)}%`]))
        return b
      })),
    ]))
  })
  return h('section', { class: 'card model' }, [
    h('h3', {}, [t.modelTitle]),
    h('h4', {}, [t.modelLedgerTitle]), h('p', { class: 'hint' }, [t.modelLedgerHint]), ledger,
    h('h4', {}, [t.modelExternalTitle]), h('p', { class: 'hint' }, [t.modelHint]),
    chips.length ? h('p', { class: 'chips' }, chips) : h('p', { class: 'muted' }, [t.modelNone]),
  ])
}
