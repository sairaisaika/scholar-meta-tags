/**
 * 标签页用的两个小判断（纯函数，不碰浏览器）。
 */
import { normalizeTag } from 'scholar-meta'

/** 地址 `#/t/<标签>` 里的标签 → 标签键：与入库时同一套归一（不分大小写、去多余空格）；归一不出来就原样 */
export const tagKeyOfRoute = (raw: string): string => normalizeTag(raw) ?? raw

/**
 * 一条待定裁决还有没有人支持。提出者自己撤回、或只有模型建议而有一个人不认可时，裁决仍是「待定」，但支持者是 0——
 * 这样的标签不算「这篇带这个标签」。没有比例裁决信息时不猜，按有人支持处理。
 */
export const hasSupporter = (p: { decision: { quorum?: { add: number } | null } }): boolean => !(p.decision.quorum && p.decision.quorum.add === 0)
