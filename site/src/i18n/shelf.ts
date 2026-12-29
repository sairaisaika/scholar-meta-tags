/** 文案：首页书架 */
import type { Section } from './section.js'

export const shelf = {
  shelfTitle: { zh: '打样书架', en: 'Sample shelf' },
  shelfHint: {
    zh: '导出里已有的作品（按最近更新）。',
    en: 'Works already in the export (most recently updated first).',
  },
  shelfEmpty: {
    zh: '导出里还没有作品——从上面贴一篇开始。',
    en: 'No works in the export yet — paste one above to start.',
  },
  shelfMissing: {
    zh: '本站还没有发布导出（或此页在没有服务器的情况下打开）：书架为空，标注照常可用。',
    en: 'No export has been published yet (or this page was opened without a server): the shelf is empty, annotating works as usual.',
  },
  shelfBad: {
    zh: '导出读不进来（{n} 个问题）。页面照常可用，书架暂空。',
    en: 'The export could not be read ({n} problems). The page still works; the shelf is empty for now.',
  },
  shelfCounts: {
    zh: '{works} 篇 · {assertions} 条断言 · {contributors} 位贡献者 · 生成于 {at}',
    en: '{works} works · {assertions} assertions · {contributors} contributors · generated {at}',
  },
  shelfAgeNow: { zh: '（不到 1 小时前）', en: ' (less than an hour ago)' },
  shelfAgeHours: { zh: '（{n} 小时前）', en: ' ({n} h ago)' },
  shelfAgeDays: {
    zh: '（{n} 天前，超过 {limit} 小时没更新：新的标注可能还没显示出来）',
    en: ' ({n} days ago, not updated for over {limit} hours: recent annotations may not show yet)',
  },
  tagsCount: { zh: '{n} 篇', en: '{n} works' },
} satisfies Section
