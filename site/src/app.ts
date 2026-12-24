/**
 * 页面共享的上下文：语言、词典、导出状态、本会话里从 OpenAlex 取到的名片（只在内存）、导航。
 * OpenAlex 客户端按需建：只有用户点「向 OpenAlex 查询 / 搜候选」时才会发请求（不带 key）。
 */
import type { EvidenceMessageCatalog, EvidenceWorkCard } from 'scholar-meta'
import { createOpenAlexClient, type OpenAlexClient } from 'scholar-meta/openalex'
import { config, type ExportState, type Loaded } from './data.js'
import type { Locale, Strings } from './i18n.js'

export interface App {
  locale: Locale
  t: Strings
  m: EvidenceMessageCatalog
  exportState: ExportState
  data: Loaded | null
  /** 作品键 → 本会话里从 OpenAlex 取到的名片（含摘要，只显示不存） */
  cards: Map<string, EvidenceWorkCard>
  navigate(hash: string): void
  rerender(): void
  /** 把导出重新取一遍（没取到、或取得不全时给用户的「再取一次」） */
  reloadExport(): void
}

let client: OpenAlexClient | null = null
export function openalex(): OpenAlexClient {
  if (!client) client = createOpenAlexClient({ baseUrl: config.openalex.baseUrl, log: () => { /* 页面不往控制台倒错误：失败已在界面上说明 */ } })
  return client
}

/**
 * 导出里找不到某样东西时，能不能据此说「没有」：还在加载、没取到、取得不全，都不能。
 * `null` ＝ 导出是全的（或确实没有导出），找不到就是没有。
 */
export function exportGap(app: App): 'loading' | 'failed' | 'partial' | null {
  const s = app.exportState
  if (s.status === 'loading' || s.status === 'failed') return s.status
  return s.status === 'ok' && s.missing.length > 0 ? 'partial' : null
}

/** 名片按作品键与各别名键都记住（只在内存里） */
export function rememberCard(app: App, key: string, card: EvidenceWorkCard) {
  app.cards.set(key, card)
  if (card.doi) app.cards.set(`doi:${card.doi}`, card)
  if (card.id) app.cards.set(card.id, card)
  if (card.pmid) app.cards.set(`pmid:${card.pmid}`, card)
}

export const routeWork = (key: string) => `#/w/${encodeURIComponent(key)}`
export const routeTag = (key: string) => `#/t/${encodeURIComponent(key)}`
