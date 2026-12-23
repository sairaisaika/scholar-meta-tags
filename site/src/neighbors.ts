/**
 * 同议题旁路文件（`neighbors/<hh>.jsonl`）的读取与还原。
 * 导出端用紧凑编码写（scripts/lib/export-core.ts 的 `compactNeighborhood`），这里还原成引擎的 `EvidenceFrameNeighborhood`，
 * 再交给引擎的 `presentFrameNeighborhood`。还原只补回编码时省掉的东西（五组的级别、经由概念的名字、地图的零格子），不改语义。
 */
import {
  EVIDENCE_FRAME_SLOTS,
  type EvidenceConcept, type EvidenceFrameMatch, type EvidenceFrameNeighborhood, type EvidenceFrameTerm, type EvidenceStudyFrame,
} from 'scholar-meta'
import { fetchText } from './fetching.js'

const MATCH: Record<string, EvidenceFrameMatch> = { e: 'exact', b: 'broader', n: 'none', u: 'unknown', c: 'common' }

interface Compact {
  w: string; t: string | null; y: number | null; r: 'core' | 'near' | 'related'; p: boolean | null; n: number
  m: string; v?: Record<string, string[]>
}
export interface NeighborRow {
  work_id: string
  seed: EvidenceStudyFrame
  counts: EvidenceFrameNeighborhood['counts']
  truncated: number
  neighbors: Compact[]
  map: { i: string[]; o: string[]; cells: Array<[number, number, number]>; studies: number }
  queue: string[]
  caveats: EvidenceFrameNeighborhood['caveats']
  terms: Record<string, { label: string }>
}

const isRow = (x: unknown): x is NeighborRow => {
  const r = x as Partial<NeighborRow> | null
  return !!r && typeof r.work_id === 'string' && !!r.seed && r.seed.work_id === r.work_id && !!r.counts && Array.isArray(r.neighbors) && !!r.map && Array.isArray(r.map.cells)
    && r.neighbors.every((n) => !!n && typeof n.w === 'string' && typeof n.m === 'string' && /^[ebnuc]{5}$/.test(n.m))
}

/** 旁路文件的一行 → 引擎的形状。概念名字从词表取（各语言），词表外的键用这一行存的名字 */
export function inflateNeighborRow(row: NeighborRow, concepts: readonly EvidenceConcept[]): EvidenceFrameNeighborhood {
  const byId = new Map(concepts.map((c) => [c.id, c]))
  const term = (key: string): EvidenceFrameTerm => {
    const c = byId.get(key)
    if (c) return { key, label: c.label.en ?? Object.values(c.label)[0] ?? key, labels: { ...c.label } }
    return { key, label: row.terms[key]?.label ?? key }
  }
  const dense = row.map.i.map(() => row.map.o.map(() => 0))
  for (const [i, j, n] of row.map.cells) if (dense[i] && j >= 0 && j < row.map.o.length) dense[i]![j] = n
  return {
    seed: row.seed, counts: row.counts, truncated: row.truncated, queue: row.queue, caveats: row.caveats,
    neighbors: row.neighbors.map((x) => ({
      work_id: x.w, title: x.t, year: x.y, ring: x.r, primary: x.p, rows: x.n,
      slots: EVIDENCE_FRAME_SLOTS.map((slot, k) => ({ slot, match: MATCH[x.m[k] ?? 'u'] ?? 'unknown', via: (x.v?.[slot] ?? []).map(term), seed: [], other: [] })),
      shared_topics: [], shared_tags: [], // 旁路文件不存（页面不用）
    })),
    map: { interventions: row.map.i.map(term), outcomes: row.map.o.map(term), cells: dense, studies: row.map.studies },
  }
}

/** `failed` ＝ 没取成（网络、服务器错误、超时）：不是「没有」，页面要如实说，也不记住这次失败 */
export type NeighborState = { status: 'ok'; row: NeighborRow | null } | { status: 'failed' }
const cache = new Map<string, Promise<NeighborState>>()

/** 一篇作品的同议题：只取它所在的那一片（与作品分片同一种分法）。404 ⇒ 没有；取不成 ⇒ failed */
export function loadNeighbors(base: string, workId: string): Promise<NeighborState> {
  const hit = cache.get(workId)
  if (hit) return hit
  const run = (async (): Promise<NeighborState> => {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return { status: 'ok', row: null }
    if (typeof crypto === 'undefined' || !crypto.subtle) return { status: 'failed' }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(workId)))
    const hh = (digest[0] ?? 0).toString(16).padStart(2, '0')
    const file = await fetchText(`${base.replace(/\/+$/, '')}/neighbors/${hh}.jsonl`)
    if (file.kind === 'absent') return { status: 'ok', row: null }
    if (file.kind === 'failed') return { status: 'failed' }
    for (const line of file.text.split('\n')) {
      if (!line.trim()) continue
      let v: unknown
      try { v = JSON.parse(line) } catch { continue }
      if (!v || typeof v !== 'object' || (v as { work_id?: unknown }).work_id !== workId) continue
      // 找到了这一篇，形状却认不得（编码换了版本、文件坏了）：是「没取成」，不是「没有」
      return isRow(v) ? { status: 'ok', row: v } : { status: 'failed' }
    }
    return { status: 'ok', row: null }
  })().catch((): NeighborState => ({ status: 'failed' }))
  cache.set(workId, run)
  void run.then((r) => { if (r.status === 'failed' && cache.get(workId) === run) cache.delete(workId) })
  return run
}
