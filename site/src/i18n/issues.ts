/** 文案：提交前的问题提示与预览 */
import type { Section } from './section.js'

export const issues = {
  issuesTitle: { zh: '表单检查', en: 'Form check' },
  noIssues: { zh: '没有问题。', en: 'No problems.' },
  issue_missing_or_invalid_context: {
    zh: '语境不完整（结局 / 比较 / 时点 / 单位 / 出处）。',
    en: 'Context incomplete (outcome / comparison / timepoint / unit / location).',
  },
  issue_invalid_or_duplicate_outcome_id: { zh: '行号无效或重复。', en: 'Row id invalid or duplicated.' },
  issue_too_many_outcomes: { zh: '行太多。', en: 'Too many rows.' },
  previewTitle: { zh: '预览：提交之后', en: 'Preview: after you submit' },
  pendingFirst: { zh: '你这条先是「待定」。', en: 'Your submission starts as “pending”.' },
  ladderScopeTag: {
    zh: '按标签「{tags}」圈出的 {n} 条记录算',
    en: 'Computed over the {n} records selected by tag “{tags}”',
  },
  ladderScopeAll: {
    zh: '按导出里全部 {n} 条记录算（这篇还没有标签圈定范围）',
    en: 'Computed over all {n} records in the export (this work has no tags to scope by yet)',
  },
  framesTitle: { zh: '哪个 frame 变了', en: 'Which frame changes' },
  framesNone: { zh: '没有数字行：frame 不变。', en: 'No numeric row: frames unchanged.' },
  framesUnchanged: { zh: '现有 frame 都没变。', en: 'No existing frame changes.' },
  synthesisNote: {
    zh: '即使凑够 5 篇，也要编辑核验独立性、审核过行，才会出汇总菱形——社区抄录本身不能出菱形。',
    en: 'Even with 5 studies, a pooled diamond needs an editor to verify independence and review the rows — community transcription alone never produces one.',
  },
} satisfies Section
