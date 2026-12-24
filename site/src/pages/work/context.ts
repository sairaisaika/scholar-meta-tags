/**
 * 作品页的上下文：这一页是哪篇作品、草稿、词典、几节共用的重画登记，在这里一次备齐，各节只从它拿东西。
 * 也放几节都要用的小件（导出不全时的说明、「再取一次」、差异字段的叫法）。不画任何一节，也不引任何一节。
 * 字段只读：要改的是 `draft`、`cands` 里面的内容，不是换掉它们。
 */
import {
  DEFAULT_COMMUNITY_POLICY,
  type EvidenceCommunityWork, type EvidenceConcept, type EvidenceMessageCatalog, type EvidenceWorkCard, type EvidenceWorkRef,
} from 'scholar-meta'
import { type App, exportGap } from '../../app.js'
import { findWork, vocabConcepts } from '../../data.js'
import { button, h } from '../../dom.js'
import { emptyDraft, nextRowId, type Draft } from '../../draft.js'
import type { Locale, Strings } from '../../i18n.js'
import { candDrafts, carriedTagText, drafts, readSaved, writeSaved, type CandDraft } from './saved.js'

/** 画之前就定下来的东西 */
export interface WorkData {
  readonly app: App
  readonly t: Strings
  /** 同一份词典，按拼出来的键取（`issue_<码>`、`fv_<值>`） */
  readonly tr: Record<string, string>
  readonly m: EvidenceMessageCatalog
  readonly locale: Locale
  /** 引擎的展示函数要的选项 */
  readonly po: { readonly locale: Locale }
  /** 地址里的作品键（`workId` 是导出里的那一个，可能不同） */
  readonly key: string
  readonly workRef: EvidenceWorkRef
  readonly workId: string
  /** 导出里的这一篇；没有就是 null */
  readonly work: EvidenceCommunityWork | null
  readonly card: EvidenceWorkCard | null
  readonly cardSource: string | null
  /** 导出里没有这一篇，而导出还没到、没取到或不全：不能说成「没有」 */
  readonly gap: ReturnType<typeof exportGap>
  readonly concepts: EvidenceConcept[]
  /** 复录比对的容差（导出清单里的那份规则；没有导出就用引擎的缺省） */
  readonly tolerance: { readonly relative: number; readonly absolute: number }
  /** 这次新抄的一行用的行号 */
  readonly rowId: string
  readonly draft: Draft
  /** 候选数字的盲复录草稿（序号 → 草稿） */
  readonly cands: Record<number, CandDraft>
  /** 同一个对象在几处各有一组投票按钮：对象 → 各处的重画 */
  readonly voteDraws: Map<string, Set<() => void>>
  readonly reasonBoxes: Map<string, Set<HTMLInputElement>>
  /** 分组区「认可并提出」按钮的重画：表单里的新标签变了就跟着变 */
  readonly proposeDraws: Set<() => void>
  /** 把草稿与候选的盲复录状态写进这个标签页的存储（每次改动之后） */
  readonly save: () => void
}

/** 各节收的上下文：再加上「草稿变了，重算检查、预览与提交，并存草稿」 */
export interface WorkContext extends WorkData {
  readonly update: () => void
}

/** 表单节交出来的把手：别的节靠它往「加标签」那里放东西 */
export interface FormHandle {
  readonly section: HTMLElement
  /** 输入框里敲了、还没加入的文字 */
  readonly tagText: () => string
  /** 把一个标签填进输入框（不加入），焦点放过去 */
  readonly fillTag: (raw: string) => void
  /** 把一个标签当成你提出的放进表单，再点一次拿掉 */
  readonly proposeTag: (raw: string) => void
}

export function createWorkData(app: App, key: string, workRef: EvidenceWorkRef): WorkData {
  const { t, m, locale } = app
  const work = findWork(app.data, key)
  const workId = work?.work_id ?? key
  const card: EvidenceWorkCard | null = work?.card ?? app.cards.get(key) ?? null
  const cardSource = work?.card ? t.cardFromExport : card ? t.cardFromOpenAlex : null
  const saved = drafts.has(workId) && candDrafts.has(workId) ? null : readSaved(workId)
  const draft = drafts.get(workId) ?? saved?.draft ?? emptyDraft()
  drafts.set(workId, draft)
  const cands = candDrafts.get(workId) ?? saved?.cands ?? {}
  candDrafts.set(workId, cands)
  return {
    app, t, tr: t as unknown as Record<string, string>, m, locale, po: { locale }, key, workRef, workId, work, card, cardSource, draft, cands,
    gap: work ? null : exportGap(app),
    concepts: app.data?.concepts ?? vocabConcepts(),
    tolerance: app.data?.exp.manifest.policy.row.tolerance ?? DEFAULT_COMMUNITY_POLICY.row.tolerance,
    rowId: nextRowId(work),
    voteDraws: new Map(), reasonBoxes: new Map(), proposeDraws: new Set(),
    save: () => writeSaved(workId, draft, candDrafts.get(workId) ?? {}),
  }
}

/** 导出不全时的说明；导出是全的就没有 */
export function gapNote(ctx: WorkData): HTMLElement | null {
  const { gap, t } = ctx
  return gap === null ? null : h('p', { class: gap === 'loading' ? 'muted' : 'warn', 'data-export-gap': gap }, [gap === 'loading' ? t.loading : gap === 'failed' ? t.workExportFailed : t.workMaybeMissing])
}

type RetrySection = 'frames' | 'candidates' | 'model'
/**
 * 旁路文件没取到时的「再取一次」：重画这一页（没取成的不留缓存，重画就会重取），留在原来的位置；草稿在内存里，不丢，
 * 敲了一半还没加入的标签也带过去。重画换掉了整页，键盘焦点放到重取的那一节的标题上，不让它掉回页面开头。
 */
export const retrySide = (ctx: WorkContext, form: FormHandle, section: RetrySection): HTMLButtonElement => button(ctx.t.exportRetry, () => {
  const y = window.scrollY
  const typed = form.tagText()
  if (typed) carriedTagText.set(ctx.workId, typed)
  ctx.app.rerender()
  window.scrollTo(0, y)
  const head = document.querySelector<HTMLElement>(`.page.work section.card.${section} > h3`)
  if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }) }
}, { class: 'vote', 'data-action': 'retry-side' })

/** 比对出的差异字段：用界面语言写，不显示内部键名 */
export function diffText(ctx: WorkData, diffs: readonly string[]): string {
  const { t } = ctx
  const DIFF_LABEL: Record<string, string> = { direction: t.direction, metric: t.metric, higher_is_better: t.hib, value: t.value, ci_low: t.ciLow, ci_high: t.ciHigh, n: t.n, p_value: t.p, effect: t.diffEffect }
  return diffs.map((d) => DIFF_LABEL[d] ?? d).join(t.listSeparator)
}
