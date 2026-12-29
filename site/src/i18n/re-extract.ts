/** 文案：盲复录 */
import type { Section } from './section.js'

export const reExtract = {
  reExtract: { zh: '复录', en: 'Re-extract' },
  reExtractTitle: { zh: '盲复录第 {row} 行', en: 'Blind re-extraction of row {row}' },
  reExtractHint: {
    zh: '不看原值，自己从原文把这一行再抄一遍；录完比对。一致 ⇒ 认可 + 独立复录 +1；不一致 ⇒ 自动争议并列出差异。上面这一行的数字与方向缺省藏着；在这一行或这里点「显示原值」都会记成 peeked：仍计一票，但不算独立复录（之后藏回去、取消复录或刷新页面都不会改回没看过）。',
    en: 'Without looking at the original values, transcribe this row again from the paper; then compare. Match ⇒ endorsement + 1 independent re-extraction; mismatch ⇒ automatic dispute listing the differences. The row’s numbers and direction are hidden by default; “Show original”, on the row or here, records peeked: still one vote, not an independent re-extraction (hiding them again, cancelling or reloading does not undo it).',
  },
  rowBare: {
    zh: '{row} · {outcome} · {comparison} · {timepoint}（{locator}）',
    en: '{row} · {outcome} · {comparison} · {timepoint} ({locator})',
  },
  rowValuesHidden: { zh: '数字与方向已藏起', en: 'numbers and direction hidden' },
  diffEffect: { zh: '整组数字', en: 'the whole set of numbers' },
  showOriginal: { zh: '显示原值', en: 'Show original' },
  hideOriginal: { zh: '隐藏原值', en: 'Hide original' },
  peeked: { zh: '你看过原值（peeked）', en: 'You looked at the original (peeked)' },
  compare: { zh: '比对', en: 'Compare' },
  matchOk: {
    zh: '一致：将作为「认可」提交（带复录）。',
    en: 'Match: will be submitted as an endorsement (with your re-extraction).',
  },
  matchDiff: {
    zh: '不一致：将作为「不认可」提交，差异字段：{fields}',
    en: 'Mismatch: will be submitted as a dispute; differing fields: {fields}',
  },
  reExtractReason: {
    zh: '盲复录与原值不一致的字段：{fields}',
    en: 'Blind re-extraction differs from the original in: {fields}',
  },
  cancel: { zh: '取消', en: 'Cancel' },
} satisfies Section
