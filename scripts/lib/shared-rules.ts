/**
 * 入库端与页面两边都要守的同一条规则里的数与清单：各只在这里定义一处，两边都从这里引。
 * 只放常量，不放校验逻辑、不放文案（拒收的句子在 `intake-core.ts`，页面的句子在页面词典）。
 * 这个文件会被打进浏览器包，所以不许引入任何东西（卫生检查守着）。
 */

/** 公开导出多少小时没更新就算旧了：首页用提示色标出来，每周的线上检查判失败（site/test/live.mjs 另写了一份，测试核对相同） */
export const STALE_EXPORT_HOURS = 48

/** 不认可（dispute）要写的理由最少多少字 */
export const MIN_DISPUTE_REASON = 10

/**
 * 评议时能表的态。种类本身来自引擎（断言操作里属于评议的那三个），平台不自己发明；
 * 这里只是两边共用的同一份清单，入库端把它登记进「每种断言收哪些操作」那张表时，由类型对着引擎核一遍。
 */
export const REVIEW_OPS = ['endorse', 'dispute', 'unsure'] as const
export type ReviewOp = (typeof REVIEW_OPS)[number]
