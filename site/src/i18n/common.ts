/** 文案：站名、导航与通用的几句 */
import type { Section } from './section.js'

export const common = {
  siteTitle: { zh: '论文标注', en: 'Paper annotations' },
  tagline: {
    zh: '公开、可审计：仓库就是数据库，规则来自 scholar-meta 引擎。',
    en: 'Public and auditable: the repository is the database, the rules come from the scholar-meta engine.',
  },
  navHome: { zh: '入口', en: 'Start' },
  navAbout: { zh: '规则与隐私', en: 'Rules & privacy' },
  langLabel: { zh: '语言', en: 'Language' },
  loading: { zh: '加载中…', en: 'Loading…' },
} satisfies Section
