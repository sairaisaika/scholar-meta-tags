/** 文案：作品页的三个问题 */
import type { Section } from './section.js'

export const questions = {
  qTitle: { zh: '三个问题', en: 'Three questions' },
  q1: { zh: '它讲什么？', en: 'What is it about?' },
  q1Hint: {
    zh: '给已有标签点 ✓ / ✗ / ？，或加新标签。标签只决定「选哪一批论文」。',
    en: 'Vote ✓ / ✗ / ? on existing tags or add a new one. Tags only decide which papers get selected.',
  },
  voteEndorse: { zh: '✓ 认可', en: '✓ Endorse' },
  voteDispute: { zh: '✗ 不认可', en: '✗ Dispute' },
  voteUnsure: { zh: '？不确定', en: '? Unsure' },
  voteClear: { zh: '撤销', en: 'Clear' },
  disputeReason: { zh: '不认可的理由（至少 10 字）', en: 'Reason for disputing (at least 10 characters)' },
  newTag: { zh: '新标签', en: 'New tag' },
  newTagPlaceholder: { zh: '比如：失眠认知行为治疗', en: 'e.g. CBT for insomnia' },
  addTag: { zh: '加上', en: 'Add' },
  normalisedAs: { zh: '归一为「{key}」', en: 'Normalised to “{key}”' },
  sameKeyCount: { zh: '同键已有 {n} 篇', en: '{n} works already carry this key' },
  sameKeyNone: { zh: '同键还没有别的作品', en: 'No other work carries this key yet' },
  facetWord: {
    zh: '「{word}」是分面词表里的值——放到「什么研究 / 人群 / 场景」里更合适，别做成标签。',
    en: '“{word}” is a value in the facet vocabulary — put it under “what kind of study / population / setting” rather than a tag.',
  },
  tagInvalid: { zh: '这个标签归一后为空。', en: 'This tag is empty after normalisation.' },
  tagTooLong: { zh: '这个标签太长：最多 {max} 个字符。', en: 'This tag is too long: {max} characters at most.' },
  tagAlreadyOnWork: {
    zh: '这篇已经有这个标签（现在是「{state}」）：要表态，用上面「这篇现在被说成什么」里它旁边的按钮；再加一次会多提交一条「加标签」。',
    en: 'This work already carries this tag (currently “{state}”): to take a position, use the buttons beside it under “What is said about this work”; adding it again submits one more “add tag”.',
  },
  remove: { zh: '去掉', en: 'Remove' },
  q2: { zh: '它是什么研究？', en: 'What kind of study is it?' },
  q2Hint: {
    zh: '读原文的方法部分再选；出版物形态（article / review…）不是研究设计。选了就必须写原文位置。',
    en: 'Read the methods section first; the publication type (article / review…) is not the study design. Choosing a design requires a location in the paper.',
  },
  designLocator: { zh: '原文位置（必填）', en: 'Location in the paper (required)' },
  locatorPlaceholder: {
    zh: '比如：Methods 第 2 段 · Table 1 · p. 3',
    en: 'e.g. Methods para 2 · Table 1 · p. 3',
  },
  locatorRequired: {
    zh: '选了研究设计就要写原文位置：没写不能提交。',
    en: 'A study design needs its location in the paper: it cannot be submitted without one.',
  },
  rowLocatorRequired: {
    zh: '结果行（主结局那一行）要写「原文位置」：没写不能提交。',
    en: 'The result row (the main outcome) needs its “location in the paper”: it cannot be submitted without one.',
  },
  rowRejected: {
    zh: '上面这些不改，这一行入库时会被整行拒掉——不是只忽略有问题的那一项。请先改正再提交。',
    en: 'Unless the points above are fixed, the intake rejects this whole row — it does not just ignore the faulty item. Please correct it before submitting.',
  },
  tooManyItems: {
    zh: '这次要提交 {n} 条断言，超过每个 issue 最多 {max} 条的上限：超出的会在入库时被拒。请分几次提交。',
    en: 'This draft has {n} assertions, more than the {max} one issue may carry: the excess would be rejected at intake. Please submit in several goes.',
  },
} satisfies Section
