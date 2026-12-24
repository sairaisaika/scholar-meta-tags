/**
 * 作品页的草稿放在哪：按作品键留在内存里（切语言不丢），同时存在这个标签页的 sessionStorage 里（刷新不丢，关掉标签页就没了，不发给任何人）。
 * 这里只管存与取；草稿长什么样在 draft.ts，什么时候存由各节改完之后调上下文的 `save` / `update`。
 */
import { emptyReExtract, reviveDraft, reviveReExtract, type Draft, type ReExtractDraft } from '../../draft.js'

export const drafts = new Map<string, Draft>()
export type CandDraft = ReExtractDraft & { open: boolean; filled: boolean; compares: number }
export const emptyCand = (): CandDraft => ({ ...emptyReExtract(), open: false, filled: false, compares: 0 })
/** 每条候选的盲复录草稿与「看过数字」标记（按作品键 + 序号，切语言不丢；不放进 draft.reExtract——那里的每一条都会变成对结果行的提交） */
export const candDrafts = new Map<string, Record<number, CandDraft>>()
/** 「再取一次」重画整页时，把已经敲进「加标签」输入框、还没加入的文字带到新画的那一页（作品键 → 文字；用一次就清） */
export const carriedTagText = new Map<string, string>()

// ── 草稿存在这个标签页里（sessionStorage）：刷新不丢；隐私模式下存不了就只留在内存里 ──
const storeKey = (workId: string) => `smt-draft:${workId}`
export function readSaved(workId: string): { draft: Draft; cands: Record<number, CandDraft> } {
  let raw: unknown = null
  try { raw = JSON.parse(window.sessionStorage.getItem(storeKey(workId)) ?? 'null') } catch { /* 读不了或不是 JSON：当没存过 */ }
  const o = raw && typeof raw === 'object' ? raw as { draft?: unknown; cands?: unknown } : {}
  const cands: Record<number, CandDraft> = {}
  for (const [i, v] of Object.entries(o.cands && typeof o.cands === 'object' ? o.cands as Record<string, unknown> : {})) {
    const c = v as Partial<CandDraft> | null
    if (!c || typeof c !== 'object' || !/^\d+$/.test(i)) continue
    const compares = typeof c.compares === 'number' && Number.isFinite(c.compares) ? c.compares : 0
    // 比对结果与「已填进表单」不留：刷新之后要再比一次
    cands[Number(i)] = { ...reviveReExtract(c), result: null, open: c.open === true, filled: false, compares }
  }
  return { draft: reviveDraft(o.draft), cands }
}
export function writeSaved(workId: string, draft: Draft, cands: Record<number, CandDraft>): void {
  try { window.sessionStorage.setItem(storeKey(workId), JSON.stringify({ draft, cands })) } catch { /* 存不了：草稿仍在内存里 */ }
}
