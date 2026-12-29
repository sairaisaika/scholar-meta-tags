/** 文案：导出没取到、没取全时的说法：没取到 ≠ 没有 */
import type { Section } from './section.js'

export const exportState = {
  exportPartial: {
    zh: '数据不全：导出里有 {n} 个部分这次没取到（{parts}）。下面只是取到的那些——这里没出现的作品、标签或数字，不等于没有。',
    en: 'Incomplete data: {n} part(s) of the export could not be loaded this time ({parts}). What you see below is only what was loaded — a work, tag or number missing here does not mean it does not exist.',
  },
  exportPartsMore: { zh: '{parts}，另有 {rest} 个', en: '{parts}, and {rest} more' },
  listSeparator: { zh: '、', en: ', ' },
  partItem: { zh: '{path}（{why}）', en: '{path} ({why})' },
  partWhy_timeout: { zh: '超时', en: 'timed out' },
  partWhy_error: { zh: '请求失败', en: 'request failed' },
  partWhy_absent: { zh: '清单里有、服务器上没有', en: 'listed in the manifest but not on the server' },
  partWhy_garbled: { zh: '取回来的内容不对', en: 'the content received is not valid data' },
  exportFailedError: {
    zh: '本站的导出这次没取到（网络或服务器出错）——不等于还没有导出，也不等于没有作品。加标签、选研究设计照常可用；新抄结果行要等取到之后。',
    en: 'The export of this site could not be loaded this time (network or server error) — this does not mean there is no export or no works. Adding tags and choosing a study design work as usual; a new result row has to wait until the export has loaded.',
  },
  exportFailedTimeout: {
    zh: '本站的导出这次没取到（等了很久没有回应，超时）——不等于还没有导出，也不等于没有作品。加标签、选研究设计照常可用；新抄结果行要等取到之后。',
    en: 'The export of this site could not be loaded this time (no response for a long time; timed out) — this does not mean there is no export or no works. Adding tags and choosing a study design work as usual; a new result row has to wait until the export has loaded.',
  },
  exportRetry: { zh: '再取一次', en: 'Try again' },
  shelfFailed: {
    zh: '导出没取到，这里暂时列不出来（不是空的）。',
    en: 'The export could not be loaded, so nothing can be listed here for now (it is not empty).',
  },
  lookupLoading: {
    zh: '本站的导出还在加载：加载完会接着告诉你本站有没有这篇。',
    en: 'The export of this site is still loading: once it has loaded you will be told here whether this work is in it.',
  },
  lookupExportFailed: {
    zh: '本站的导出没取到，现在不知道本站有没有这篇。可以点页面上方的「再取一次」，或向 OpenAlex 查询。',
    en: 'The export could not be loaded, so it is unknown whether this site has this work. Use "Try again" at the top of the page, or ask OpenAlex.',
  },
  lookupPartial: {
    zh: '取到的那些里没有这篇——但数据不全，它可能在没取到的那一部分里。可以点页面上方的「再取一次」，或向 OpenAlex 查询。',
    en: 'Not found in what was loaded — but the data is incomplete, so it may be in the part that could not be loaded. Use "Try again" at the top of the page, or ask OpenAlex.',
  },
  workExportFailed: {
    zh: '本站的导出没取到，所以这里显示不出这一篇已有的名片与表态（不是没有）。可以点页面上方的「再取一次」。',
    en: 'The export could not be loaded, so the existing card and statements for this work cannot be shown (this does not mean there are none). Use "Try again" at the top of the page.',
  },
  workMaybeMissing: {
    zh: '数据不全：这一篇可能在没取到的那一部分里，所以这里显示不出它已有的名片与表态（不是没有）。可以点页面上方的「再取一次」。',
    en: 'Incomplete data: this work may be in the part that could not be loaded, so its existing card and statements cannot be shown (this does not mean there are none). Use "Try again" at the top of the page.',
  },
  tagMaybeMissing: {
    zh: '取到的那些里没有带这个标签的作品——但数据不全，可能在没取到的那一部分里。',
    en: 'No work with this tag in what was loaded — but the data is incomplete, so there may be some in the part that could not be loaded.',
  },
  rowNeedsExport: {
    zh: '现在不知道这篇已有哪些结果行（本站的数据没取到或不全），新抄的一行可能与已有的撞号：请先点页面上方的「再取一次」，取到之后再提交结果行。',
    en: 'The result rows this work already has are unknown right now (the data of this site could not be loaded, or is incomplete), so a new row could reuse the number of an existing one. Use "Try again" at the top of the page first, and submit the result row once the data has loaded.',
  },
  rowNeedsExportLoading: {
    zh: '本站的数据还在加载：加载完才知道这篇已有哪些结果行，结果行请稍后再提交。',
    en: 'The data of this site is still loading: the result rows this work already has are known only once it has loaded. Please submit the result row a little later.',
  },
} satisfies Section
