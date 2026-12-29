/** 文案：规则与隐私页 */
import type { Section } from './section.js'

export const about = {
  aboutTitle: { zh: '规则与隐私', en: 'Rules & privacy' },
  aboutPolicy: { zh: '裁决参数', en: 'Decision parameters' },
  aboutPolicyHint: {
    zh: '来自 config/smt.config.json（导出里的 manifest.policy 以导出为准）。',
    en: 'From config/smt.config.json (the export’s manifest.policy is authoritative when present).',
  },
  aboutKnobs: {
    zh: '置信度旋钮：几个人一致才算「认可」',
    en: 'Confidence knob: how many people must agree for “accepted”',
  },
  aboutKnobsHint: {
    zh: '贡献者层按支持比例裁决：Wilson 区间（两侧 {conf}）整体高于 {thr} ⇒ 认可，整体低于 ⇒ 否决，跨门槛且两边都有人 ⇒ 争议，其余待定；反对不足 {md} 人只算「挑战」，不入 n。',
    en: 'Contributors are judged by share of support: a Wilson interval (two-sided {conf}) entirely above {thr} ⇒ accepted, entirely below ⇒ rejected, straddling with votes on both sides ⇒ disputed, otherwise pending; fewer than {md} dissenters only count as a “challenge” and do not enter n.',
  },
  aboutOneSided: {
    zh: '「两侧 {conf} 区间的下界 > 门槛」等价于单侧 {one}：我们只问「支持比例有 {one} 把握高于{thr}吗」，不问上界。',
    en: '“Lower bound of the two-sided {conf} interval above the threshold” is the same as one-sided {one}: we only ask “are we {one} sure the share of support is above {thr}”, never about the upper bound.',
  },
  knobN: { zh: '表态人数', en: 'Votes' },
  knobAll: { zh: '全部认可', en: 'All endorse' },
  knobOne: { zh: '1 人反对', en: '1 dissenter' },
  knobTwo: { zh: '2 人反对', en: '2 dissenters' },
  knobLow: { zh: '区间下界', en: 'Lower bound' },
  aboutLicense: { zh: '许可', en: 'Licence' },
  aboutLicenseText: {
    zh: '代码 MIT；标注事实与书目快照 CC0 1.0（标签、分面、数值与出处位置；不含引用的原文文字）。',
    en: 'Code MIT; annotation facts and bibliographic snapshots CC0 1.0 (tags, facets, numbers and their locations; not quoted text).',
  },
  aboutPrivacy: { zh: '隐私', en: 'Privacy' },
  aboutPrivacyText: {
    zh: '这个页面不发任何外部请求，除非你主动点「向 OpenAlex 查询 / 搜候选」（届时编号或文字与你的 IP 会发给 OpenAlex）。本地 PDF 只在浏览器里读。没提交的草稿只留在这个浏览器标签页里（刷新还在，关掉标签页就没了），不发给任何人。平台只存 gh:<数字 id> 与登录名快照，不存邮箱、摘要、引文；公开 issue 与 git 历史里的登录名抹不掉。',
    en: 'This page makes no external request unless you click “Ask OpenAlex / Search candidates” (then the identifier or text and your IP go to OpenAlex). Local PDFs are read in the browser only. An unsubmitted draft stays in this browser tab only (it survives a reload and is gone when the tab closes) and is sent to no one. The platform stores only gh:<numeric id> and a login snapshot — no e-mail, abstract or quote; logins in public issues and git history cannot be erased.',
  },
  aboutHonour: { zh: '盲复录是荣誉制', en: 'Blind re-extraction is on your honour' },
  aboutHonourText: {
    zh: '作品页默认不显示结果行的原值（数字与方向），只写结局、比较、时点与出处；点「显示原值」会把 peeked: true 写进你之后对这一行的复录，所有人可见——仍计一票，但不算独立复录。我们不监视你的屏幕，只记录你自己说的话。',
    en: 'The work page hides a result row’s original values (numbers and direction) by default and shows only outcome, comparison, timepoint and location; “Show original” writes peeked: true into your later re-extraction of that row, visible to everyone — still one vote, but not an independent re-extraction. We do not watch your screen; we only record what you say.',
  },
  aboutEngine: { zh: '引擎', en: 'Engine' },
  aboutEngineText: {
    zh: '归一、作品键、验形、裁决、阶梯与 frame 全部调用 scholar-meta {engine}；本页只负责摆放。构建于 {at}。',
    en: 'Normalisation, work keys, validation, decisions, ladder and frames all call scholar-meta {engine}; this page only lays things out. Built {at}.',
  },
  engineLink: { zh: '引擎源码', en: 'Engine source' },
} satisfies Section
