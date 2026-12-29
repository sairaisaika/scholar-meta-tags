/** 文案：作品页：名片、现状、模型建议、同议题、候选数字 */
import type { Section } from './section.js'

export const work = {
  workNotFound: { zh: '这不是一个合法的作品键。', en: 'This is not a valid work key.' },
  cardTitle: { zh: '名片', en: 'Card' },
  cardFromExport: { zh: '来自本站导出的快照', en: 'Snapshot from this site’s export' },
  cardFromOpenAlex: {
    zh: '刚从 OpenAlex 取到（只在你的浏览器里，不会存）',
    en: 'Just fetched from OpenAlex (kept only in your browser)',
  },
  cardNone: { zh: '没有名片', en: 'No card' },
  cardNoneHint: {
    zh: '作品键成立，但没有书目信息。你仍可以标注；入库时平台会补名片。',
    en: 'The work key is valid but there is no bibliographic information. You can still annotate; the platform fetches a card on intake.',
  },
  abstractTitle: { zh: '摘要（仅此处显示，不入库）', en: 'Abstract (shown here only, never stored)' },
  statusTitle: { zh: '这篇现在被说成什么', en: 'What this paper is currently said to be' },
  statusNone: { zh: '还没有人说过什么。', en: 'Nobody has said anything yet.' },
  tagsTitle: { zh: '标签', en: 'Tags' },
  facetsTitle: { zh: '分面', en: 'Facets' },
  rowsTitle: { zh: '结果行', en: 'Result rows' },
  pendingTitle: { zh: '待定', en: 'Pending' },
  unsureCount: { zh: '{n} 人表示不确定', en: '{n} unsure' },
  modelTitle: { zh: '建议 · 模型', en: 'Suggestions · model' },
  modelHint: {
    zh: '来自外部源的分类（主题 / 关键词 / MeSH）。只是建议：不预选、永不计票；点一下会填进下面的新标签框，由你决定。',
    en: 'Classifications from the external source (topics / keywords / MeSH). Suggestions only: never preselected, never counted; clicking one fills the new-tag box below for you to decide.',
  },
  modelNone: { zh: '没有外部分类建议。', en: 'No external classification suggestions.' },
  modelLedgerTitle: { zh: '模型建议 · 不计票', en: 'Model suggestions · not counted' },
  modelLedgerHint: {
    zh: '打标签模型写进账本的标签。模型层永不计票：不进裁决，也不算任何人的表态；点一下只是填进下面的新标签框，由你决定。',
    en: 'Tags written to the ledger by tagging models. The model tier never votes: these take no part in adjudication and are nobody\'s statement; clicking one only fills the new-tag box below for you to decide.',
  },
  modelLedgerLine: {
    zh: '模型 {id}{version} · {n} 个标签 · 不计票',
    en: 'Model {id}{version} · {n} tags · not counted',
  },
  modelLedgerVersion: { zh: '（版本 {v}）', en: ' (version {v})' },
  modelLedgerNone: {
    zh: '账本里没有给这篇的模型建议。',
    en: 'The ledger has no model suggestions for this work.',
  },
  studyFramesTitle: {
    zh: '这篇研究的是什么 · 做同一件事的研究',
    en: 'What this paper studies · studies of the same thing',
  },
  studyFramesHint: {
    zh: '标签经概念词表分成四组。实色的是社区已经确认的，虚线的是模型建议（不计票）。对每一个都可以点 ✓ 认可、✗ 不认可（要写理由）或 ？不确定；与右侧同一个标签的投票是同一份，提交后才算票。只来自外部索引关键词的建议账本里还没有，只能点「认可并提出」，由你把它提成标签。',
    en: 'Tags are grouped through the concept vocabulary. Solid chips are confirmed by the community; dashed chips are model suggestions (not votes). For each you can press ✓ agree, ✗ disagree (with a reason) or ? unsure; it is the same vote as the one on the right for that tag, and it counts once you submit. Suggestions that come only from external-index keywords are not in the ledger yet: "agree and propose" turns one into a tag you propose.',
  },
  studyFramesOther: { zh: '其他标签', en: 'Other tags' },
  studyFramesSame: { zh: '做同一件事的研究', en: 'Studies of the same thing' },
  studyFramesFailed: {
    zh: '同议题这次没取到（不是没有）。点「再取一次」；已填的草稿不会丢。',
    en: 'The grouping could not be loaded this time (this does not mean there is none). Press “Try again”; your draft is kept.',
  },
  studyFramesNone: { zh: '导出里还没有这一篇的分组结果。', en: 'The export has no grouping for this work yet.' },
  studyFramesNoNeighbors: { zh: '没有找到做同一件事的研究。', en: 'No studies of the same thing were found.' },
  studyFramesAddTitle: { zh: '把这个建议当成你提出的标签', en: 'Propose this suggestion as your tag' },
  studyFramesPropose: { zh: '✓ 认可并提出', en: '✓ Agree and propose' },
  studyFramesSuggestionsFailed: {
    zh: '模型建议这次没取到（不是没有），分不清哪些建议已在账本里：先不对模型建议投票。点「再取一次」；已填的草稿不会丢。',
    en: 'Model suggestions could not be loaded this time (this does not mean there are none), so it is unclear which are already in the ledger: voting on model suggestions is paused. Press “Try again”; your draft is kept.',
  },
  selfEndorse: {
    zh: '你在新标签里提出了「{tag}」，又认可了它：提交后认可会被拒（不能认可自己的提出）。提出本身已经算你一票，把认可撤掉即可。',
    en: 'You propose "{tag}" as a new tag and also endorse it: the endorsement would be rejected (you cannot endorse your own proposal). Proposing already counts as your vote; withdraw the endorsement.',
  },
  studyFramesMapEmpty: {
    zh: '同组的原始研究里，还没有同时标了干预与结局的。',
    en: 'No primary study in this group has both an intervention and an outcome tagged yet.',
  },
  candTitle: {
    zh: '候选数字 · 模型从摘要读出、未经核对',
    en: 'Candidate numbers · read from the abstract by a model, not checked',
  },
  candHint: {
    zh: '这些数是便宜的模型读摘要抄下来的，没有人核对过，不是结果行，也不进任何汇总。数字默认藏着：要用，先点「盲复录」，不看候选、自己从原文抄一遍，比对后把你抄的填进下面的表单，照常提交成你的一行（那一行还要别人再盲复录才算数）。',
    en: 'A cheap model copied these numbers from the abstract. Nobody has checked them; they are not result rows and never enter any summary. The numbers are hidden: to use one, press "blind re-extract", copy it yourself from the paper without looking at the candidate, compare, then put your own numbers into the form below and submit them as your row (that row still needs someone else to re-extract it blindly).',
  },
  candFailed: {
    zh: '候选数字这次没取到（不是没有）。点「再取一次」；已填的草稿不会丢。',
    en: 'Candidate numbers could not be loaded this time (this does not mean there are none). Press “Try again”; your draft is kept.',
  },
  candNone: {
    zh: '这一篇没有候选数字（摘要里没有能直接抄的效应量，或还没读过）。',
    en: 'No candidate numbers for this work (the abstract has no effect size to copy, or it has not been read).',
  },
  candLine: {
    zh: '{outcome} · {comparison} · {timepoint} — {metric}',
    en: '{outcome} · {comparison} · {timepoint} — {metric}',
  },
  candHidden: { zh: '数字已藏起', en: 'numbers hidden' },
  candShow: { zh: '看数字', en: 'Show numbers' },
  candHide: { zh: '藏起数字', en: 'Hide numbers' },
  candPeekedNote: {
    zh: '你已经看过这条候选的数字：之后的盲复录不再是盲的。',
    en: 'You have seen this candidate\'s numbers: a re-extraction now is no longer blind.',
  },
  candModel: { zh: '模型 {id}（{version}）', en: 'model {id} ({version})' },
  candReExtract: { zh: '盲复录这条', en: 'Blind re-extract' },
  candReExtractTitle: { zh: '盲复录：{outcome}', en: 'Blind re-extraction: {outcome}' },
  candReExtractHint: {
    zh: '打开原文（不是这里的候选），找到这个结局的这项估计，自己抄一遍。点「比对」只告诉你哪几个字段和模型读的不一样，不显示模型的数。',
    en: 'Open the paper (not this candidate), find this estimate for this outcome and copy it yourself. "Compare" only tells you which fields differ from the model\'s reading; it does not show the model\'s numbers.',
  },
  candMatchOk: {
    zh: '和模型读的一致。仍以你从原文抄的为准。',
    en: 'Matches the model\'s reading. Your copy from the paper is what counts.',
  },
  candMatchDiff: {
    zh: '和模型读的不一致的字段：{fields}。回原文再核一遍；以你从原文抄的为准。',
    en: 'Fields that differ from the model\'s reading: {fields}. Check the paper again; your copy from the paper is what counts.',
  },
  candFill: { zh: '把我抄的数字填进表单', en: 'Put my numbers into the form' },
  candNoFill: {
    zh: '你已经看过这条候选的数字（或比对了太多次），这次盲复录不再是盲的，不能从这里填表。请直接在下面的表单里照原文填写。',
    en: 'You have seen this candidate\'s numbers (or compared too many times), so this re-extraction is no longer blind and cannot fill the form. Enter the numbers from the paper directly in the form below.',
  },
  candFilled: {
    zh: '已填进下面「三个问题」的表单（结局、方向与数字卡），检查后提交。',
    en: 'Filled into the "three questions" form below (outcome, direction and the numbers card). Check it, then submit.',
  },
  candForestTitle: {
    zh: '候选森林图 · {outcome} · {metric}',
    en: 'Candidate forest plot · {outcome} · {metric}',
  },
  candForestToggle: {
    zh: '同组研究的候选森林图（会显示数字）',
    en: 'Candidate forest plot of the group (shows numbers)',
  },
  candForestHint: {
    zh: '打开就算看过这些数（本篇与图里邻居的候选都不能再盲复录填表）。同一组核心邻居里、同一个结局与度量的候选，每项研究一行：方块是点估计（大小随样本量），横线是 95% 区间。不画汇总菱形——这些数没人核对，量表也未必可比。先盲复录再看。',
    en: 'Opening this counts as seeing these numbers (candidates of this work and of the neighbours shown can no longer fill the form through a blind re-extraction). Candidates for the same outcome and metric among this work\'s core group, one row per study: the square is the point estimate (sized by sample size), the line the 95% interval. No pooled diamond is drawn: nobody has checked these numbers and the scales may not be comparable. Re-extract blindly first, then look.',
  },
  candForestNone: {
    zh: '同组里还没有第二项研究有同一个结局与度量的候选，画不出候选森林图。',
    en: 'No second study in the group has a candidate for the same outcome and metric yet, so there is no candidate forest plot.',
  },
  candForestMd: {
    zh: '原始均值差：不同量表的数不可比。',
    en: 'Raw mean differences: numbers on different scales are not comparable.',
  },
  candNoValue: { zh: '—', en: '—' },
  modelLedgerFailed: {
    zh: '模型建议这次没取到（不是没有）。点「再取一次」；已填的草稿不会丢。',
    en: 'Model suggestions could not be loaded this time (this does not mean there are none). Press “Try again”; your draft is kept.',
  },
  modelExternalTitle: { zh: '外部源的分类', en: 'Classifications from the external source' },
} satisfies Section
