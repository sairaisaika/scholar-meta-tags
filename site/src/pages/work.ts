/**
 * 作品页 `#/w/<work_key>` 的拼装：备好上下文，把各节按先后摆上去。每一节一个文件，在 work/ 下，只从上下文拿东西、互不引入；要加一节，就加一个文件、在这里加一行。
 * 左名片、右「这篇现在被说成什么」，下面依次是研究框架与同议题、候选数字、模型建议、三个问题的表单，最后是检查、预览与提交。
 * 各节只建一次；检查、预览、提交按输入实时重算。草稿怎么留（切语言、刷新都不丢）在 work/saved.ts。
 */
import { workRefOfKey } from 'scholar-meta'
import type { App } from '../app.js'
import { h } from '../dom.js'
import { candidatesSection } from './work/candidates.js'
import { cardSection } from './work/card.js'
import { createWorkData, type WorkContext } from './work/context.js'
import { derivedPanels } from './work/derived.js'
import { formSection } from './work/form.js'
import { studyFramesSection } from './work/frames.js'
import { modelSection } from './work/model.js'
import { statusSection } from './work/status.js'

export function workPage(app: App, key: string): HTMLElement {
  const { t } = app
  const ref = workRefOfKey(key)
  if (!ref) return h('div', { class: 'page work' }, [h('p', { class: 'warn' }, [t.workNotFound]), h('p', {}, [h('a', { href: '#/' }, [t.backHome])])])
  const data = createWorkData(app, key, ref)
  const { issuesBox, previewBox, submitBox, update } = derivedPanels(data)
  const ctx: WorkContext = { ...data, update }
  // 先建表单：研究框架与模型建议两节要往它的「加标签」那里放东西，三节的「再取一次」要带走敲了一半的标签
  const form = formSection(ctx)
  const page = h('div', { class: 'page work' }, [
    h('header', { class: 'page-head' }, [h('p', { class: 'muted' }, [h('a', { href: '#/' }, [t.backHome])])]),
    h('div', { class: 'two' }, [cardSection(ctx), statusSection(ctx)]),
    studyFramesSection(ctx, form),
    candidatesSection(ctx, form),
    modelSection(ctx, form),
    form.section,
    h('div', { class: 'two' }, [issuesBox, previewBox]),
    submitBox,
  ])
  update()
  return page
}
