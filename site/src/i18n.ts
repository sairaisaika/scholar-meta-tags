/**
 * 页面自己的文案（中 / 英）的入口。文案按节放在 `i18n/` 下，一节一个文件，改一句去那里改；加一节 ＝ 加一个文件、在 `SECTIONS` 里加一个名字。
 * 引擎词典（研究设计、方向、度量、裁决状态、阶梯与 frame 的句子）用 `EVIDENCE_MESSAGES`，这里不重复。
 */
import { about } from './i18n/about.js'
import { common } from './i18n/common.js'
import { entry } from './i18n/entry.js'
import { exportState } from './i18n/export-state.js'
import { facetValues } from './i18n/facet-values.js'
import { issues } from './i18n/issues.js'
import { pdf } from './i18n/pdf.js'
import { questions } from './i18n/questions.js'
import { reExtract } from './i18n/re-extract.js'
import { shelf } from './i18n/shelf.js'
import { submit } from './i18n/submit.js'
import { tagPage } from './i18n/tag-page.js'
import { work } from './i18n/work.js'
import { flatten } from './i18n/section.js'

export type Locale = 'zh' | 'en'

const SECTIONS = {
  common, exportState, entry, pdf, shelf, work, questions, facetValues,
  issues, submit, reExtract, tagPage, about,
}

type KeysOf<T> = T extends unknown ? keyof T : never
export type Strings = Record<KeysOf<(typeof SECTIONS)[keyof typeof SECTIONS]>, string>
export const TEXT: Record<Locale, Strings> = { zh: flatten(SECTIONS, 'zh') as Strings, en: flatten(SECTIONS, 'en') as Strings }

export function fmt(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`))
}

/** 0–1 的比例写成百分数：整数就写整数，否则最多留四位小数（0.975 → 97.5%，0.9994 → 99.94%）——舍成 100% 就成了「绝对有把握」 */
export const percent = (x: number): string => `${Number((x * 100).toFixed(4))}%`

/** 规则页的裁决参数：两侧置信度、门槛、与它等价的单侧置信度（两侧剩下的一半归另一侧）。三处文字都从这里取，改了参数不会各说各的 */
export function quorumWords(rule: { confidence: number; threshold: number }, locale: Locale): { conf: string; one: string; thr: string; half: string } {
  const thr = percent(rule.threshold)
  const [plain, word] = locale === 'zh' ? [` ${thr} `, '一半'] : [thr, 'one half']
  const half = rule.threshold === 0.5 ? word : plain
  return { conf: percent(rule.confidence), one: percent(1 - (1 - rule.confidence) / 2), thr, half }
}
