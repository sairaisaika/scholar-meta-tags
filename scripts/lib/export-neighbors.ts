/**
 * 同议题旁路文件：每篇作品的研究框架与同议题邻居怎么算（哪些标签参与分组）、怎么编码成 `neighbors/<hh>.jsonl` 与 `neighbors.json`。零 IO。
 * 不管导出的其他文件（裁决、作品行、清单、队列、模型建议都在 `export-core.ts`，它在最后调这里的 `buildNeighbors`），也不管写盘。
 */
import { FRAME_DESIGN_TAGS, FRAME_PRIMARY_HINTS, alignStudyFramePool, normalizeTag, studyFrameFromCommunity } from 'scholar-meta'
import type {
  EvidenceCommunityWork, EvidenceConcept, EvidenceFrameMatch, EvidenceFrameNeighborhood, EvidenceFrameRing, EvidenceFrameSlot, EvidenceFrameTerm,
  EvidenceStudyFrame,
} from 'scholar-meta'
import { sha256, workShard } from './store.js'

/** 模型建议里这里用得到的那几项：每片的每一行是哪篇作品、各模型给了哪些标签（`export-core.ts` 的 `SuggestionFiles` 自然满足，不必引它） */
interface SuggestionSource {
  shards: ReadonlyMap<string, ReadonlyArray<{ work_id: string; models: ReadonlyArray<{ id: string; tags: ReadonlyArray<{ label: string }> }> }>>
}

/**
 * 一篇作品的研究框架与同议题邻居（引擎 `alignStudyFramePool` 算的，与逐篇调 `alignStudyFrames` 逐字相同）。只圈研究、不合并数字。
 * 参与分组的标签：社区裁决成立的 + 当前生效的模型建议 + 名片上外部索引的关键词与 MeSH 词（后两种页面同样标明不计票）。
 *
 * 旁路文件用紧凑编码（不改语义，标注页用 site/src/neighbors.ts 的 `inflateNeighborRow` 还原成引擎的 `EvidenceFrameNeighborhood`）：
 *   · 每个邻居的五组对齐写成一个五字符的串 `m`（顺序同 EVIDENCE_FRAME_SLOTS；e＝一样 b＝同一个上位 n＝不一样 u＝不知道 c＝只共享人人都有的），
 *     经由的概念只存键（`v`：组 → 键）；两边的原文标签、共享的主题与标签页面用不到，不存；
 *   · 地图只存非零格子 `[行, 列, 篇数]`；概念的名字从导出的 `concepts.json` 取（页面加载一次），只有不在词表里的键把名字存进这一行的 `terms`。
 */
export interface NeighborCompact {
  w: string; t: string | null; y: number | null; r: EvidenceFrameRing; p: boolean | null; n: number
  m: string; v?: Partial<Record<EvidenceFrameSlot, string[]>>
}
export interface NeighborRow {
  work_id: string
  seed: EvidenceStudyFrame
  counts: EvidenceFrameNeighborhood['counts']
  truncated: number
  neighbors: NeighborCompact[]
  map: { i: string[]; o: string[]; cells: Array<[number, number, number]>; studies: number }
  queue: string[]
  caveats: EvidenceFrameNeighborhood['caveats']
  /** 不在词表里的键 → 名字（词表里的概念从 `concepts.json` 取名字） */
  terms: Record<string, { label: string }>
}
export interface NeighborIndex {
  /** 旁路文件的编码版本：编码一改就加一，页面认不得的版本如实说没取到，不说成「没有」 */
  format: number
  /** `with_two_groups`：至少分出两组标签的作品；`with_core`：至少有一篇核心邻居的作品；`queued`：被别的论文的同议题点名、还没抽数字的原始研究（不数自己列自己） */
  counts: { works: number; with_two_groups: number; with_core: number; queued: number }
  limit: number
  shards: Array<{ path: string; works: number; sha256: string }>
}
export interface NeighborFiles { shards: Map<string, NeighborRow[]>; index: NeighborIndex }
/** 每篇列出的邻居上限（各圈篇数照样给全） */
export const NEIGHBOR_LIMIT = 12
export const NEIGHBOR_FORMAT = 1
export const neighborPath = (workId: string) => `neighbors/${workShard(workId)}.jsonl`
export const serializeNeighbors = (rows: readonly NeighborRow[]) => rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : '')
const MATCH_CODE: Record<EvidenceFrameMatch, string> = { exact: 'e', broader: 'b', none: 'n', unknown: 'u', common: 'c' }

/** 引擎的结果 → 旁路文件的一行（紧凑编码，见上） */
export function compactNeighborhood(nb: EvidenceFrameNeighborhood, conceptIds: ReadonlySet<string>): NeighborRow {
  const terms: NeighborRow['terms'] = {}
  const keep = (t: EvidenceFrameTerm) => { if (!conceptIds.has(t.key)) terms[t.key] = { label: t.label }; return t.key }
  const cells: Array<[number, number, number]> = []
  nb.map.cells.forEach((row, i) => row.forEach((n, j) => { if (n > 0) cells.push([i, j, n]) }))
  return {
    work_id: nb.seed.work_id, seed: nb.seed, counts: nb.counts, truncated: nb.truncated,
    neighbors: nb.neighbors.map((x) => {
      const v: Partial<Record<EvidenceFrameSlot, string[]>> = {}
      for (const s of x.slots) if (s.via.length > 0) v[s.slot] = s.via.map(keep)
      return {
        w: x.work_id, t: x.title, y: x.year, r: x.ring, p: x.primary, n: x.rows, m: x.slots.map((s) => MATCH_CODE[s.match]).join(''),
        ...(Object.keys(v).length > 0 ? { v } : {}),
      }
    }),
    map: { i: nb.map.interventions.map(keep), o: nb.map.outcomes.map(keep), cells, studies: nb.map.studies },
    queue: nb.queue, caveats: nb.caveats,
    terms: Object.fromEntries(Object.entries(terms).sort(([a], [b]) => (a < b ? -1 : 1))),
  }
}

/** 暴露类概念：在干预组里，但说明这是观察性的暴露研究，不从外部关键词取结局 */
const EXPOSURE_CONCEPTS = new Set(['c:intervention/prenatal-exposure', 'c:intervention/childhood-adversity', 'c:intervention/digital-media'])
/** 单独出现时只说明论文的主题、不说明量了什么的关键词（归一后）：不从外部关键词当结局 */
const TOPIC_ONLY_KEYWORDS = new Set(['attention', 'hyperactivity', 'inattention', 'adhd symptoms', 'cognition'].map((x) => normalizeTag(x) ?? x))

/** 动物研究的 MeSH 词（归一后）：这类论文不从外部关键词取结局 */
const ANIMAL_MESH = new Set(['animals', 'rats', 'mice', 'disease models, animal', 'rats, sprague dawley', 'rats, wistar', 'rats, inbred shr', 'mice, inbred c57bl'].map((x) => normalizeTag(x) ?? x))

/** 写法（归一后）→ 概念的分面；与引擎解析标签时同一规则：active 的概念，名字与别名，先到先得 */
function conceptFacetIndex(concepts: readonly EvidenceConcept[]): Map<string, EvidenceConcept['facet']> {
  const out = new Map<string, EvidenceConcept['facet']>()
  for (const c of concepts) {
    if (c.status !== 'active') continue
    for (const raw of [...Object.values(c.label ?? {}), ...(c.aliases ?? [])]) { const k = normalizeTag(raw); if (k && !out.has(k)) out.set(k, c.facet) }
  }
  return out
}

/**
 * 读摘要判角色的模型：它给了答案的作品，干预与对照只用它的（打标签器按关键词猜的角色常错：对照药、合并用药标成干预）——
 * 它的回答里干预为空，按它的提示词就是「这篇没有检验任何干预或暴露」（患病率、遗传、诊断、未治疗病人的影像），不是没答；
 * 研究对象只在它给了研究对象时才只用它的（健康志愿者、孕妇这类打标签器认不出），没给就照旧用其他来源。结局与设计词取并集。它也是模型层，永不计票。
 * 它没读的作品（没有摘要）见下面 buildNeighbors 里的说明。
 */
export const ROLES_MODEL = 'smt-abstract-roles'

/** 写法（归一后）→ 概念 id；与 `conceptFacetIndex` 同一规则 */
function conceptIdIndex(concepts: readonly EvidenceConcept[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const c of concepts) {
    if (c.status !== 'active') continue
    for (const raw of [...Object.values(c.label ?? {}), ...(c.aliases ?? [])]) { const k = normalizeTag(raw); if (k && !out.has(k)) out.set(k, c.id) }
  }
  return out
}

export function buildNeighbors(works: readonly EvidenceCommunityWork[], suggestions: SuggestionSource, concepts: readonly EvidenceConcept[]): NeighborFiles {
  const facetOf = conceptFacetIndex(concepts)
  const facetOfLabel = (label: string) => { const key = normalizeTag(label) ?? ''; return key.startsWith('vs ') ? 'comparison' : facetOf.get(key) }
  const conceptOf = conceptIdIndex(concepts)
  const rolesActive = [...suggestions.shards.values()].some((rows) => rows.some((r) => r.models.some((m) => m.id === ROLES_MODEL)))
  const suggested = new Map<string, Array<{ label: string }>>()
  // 角色模型给了研究对象的作品（这些作品不再从外部索引的人群词取研究对象）
  const rolesSubject = new Set<string>()
  for (const rows of suggestions.shards.values()) for (const r of rows) {
    const roles = r.models.find((m) => m.id === ROLES_MODEL)
    const replaced = new Set<EvidenceConcept['facet']>(roles ? ['intervention', 'comparison'] : [])
    // 语料里有角色模型、而这篇它没读（多半没有摘要）：打标签器按关键词给了两个以上不同的干预时，分不清哪个是被检验的、
    // 哪个是对照臂或合并用药，这些干预不算（独立评审：40 对核心邻居里 4 个错配有 3 个来自这种作品）。只有一个的照旧
    if (!roles && rolesActive) {
      const ivs = new Set(r.models.flatMap((m) => m.tags.filter((t) => facetOfLabel(t.label) === 'intervention').map((t) => conceptOf.get(normalizeTag(t.label) ?? '') ?? t.label)))
      if (ivs.size >= 2) replaced.add('intervention')
    }
    if (roles?.tags.some((t) => facetOfLabel(t.label) === 'population')) { replaced.add('population'); rolesSubject.add(r.work_id) }
    suggested.set(r.work_id, r.models.flatMap((m) => m.tags.filter((t) => m.id === ROLES_MODEL || !replaced.has(facetOfLabel(t.label) as EvidenceConcept['facet'])).map((t) => ({ label: t.label }))))
  }
  // 模型层的输入：打标签器的建议，外加名片上外部索引的关键词与 MeSH 词（都已存在仓里，可复现；不读摘要，平台不存摘要）。
  // 只用来分组，永不计票。外部索引的词说的是「论文谈什么」，分不清角色，所以按来源限定（独立评审抽查核心圈三成是错的之后定的）：
  //   · MeSH 只用于研究对象（人群词）：「哌甲酯」这类 MeSH 词可能是干预、对照或机制研究里的工具药；
  //   · 关键词只用于研究对象与结局，而且结局只在这篇本来就有干预（打标签器或社区给的）、又不是动物研究时才用——
  //     遗传学、动物模型、患病率论文上的「多动」「注意缺陷」是在描述症状维度，不是量了什么。
  const frames = works.filter((w) => w.card).map((w) => {
    const base = suggested.get(w.work_id) ?? []
    const baseFrame = studyFrameFromCommunity(w, concepts, { suggestions: base })
    const animal = (w.card?.mesh ?? []).some((m) => ANIMAL_MESH.has(normalizeTag(m) ?? ''))
    // 干预得是真正的干预：打标签器把产前暴露、数字媒体这类暴露也放进干预组，观察性的暴露研究不从关键词取结局
    const outcomeOk = baseFrame.slots.intervention.some((v) => v.concept_id && !EXPOSURE_CONCEPTS.has(v.concept_id)) && !animal
    // 设计词（「Cohort Studies」「Double-Blind Method」）与只说明是原始研究的词（「Longitudinal Studies」「Registries」）也放行：
    // 引擎只用它们推设计，不当内容标签（0.6.9）
    const designWord = (key: string) => key in FRAME_DESIGN_TAGS || FRAME_PRIMARY_HINTS.has(key)
    const extra = [
      ...(w.card?.keywords ?? []).filter((k) => {
        const key = normalizeTag(k) ?? ''
        const f = facetOf.get(key)
        // 角色模型给了研究对象的作品，研究对象只用它的
        const subjectOk = !rolesSubject.has(w.work_id)
        return designWord(key) || (f === 'population' && subjectOk) || (f === 'outcome' && outcomeOk && !TOPIC_ONLY_KEYWORDS.has(key))
      }),
      ...(w.card?.mesh ?? []).filter((m) => { const key = normalizeTag(m) ?? ''; return designWord(key) || (facetOf.get(key) === 'population' && !rolesSubject.has(w.work_id)) }),
    ]
    return extra.length > 0 ? studyFrameFromCommunity(w, concepts, { suggestions: [...base, ...extra.map((label) => ({ label }))] }) : baseFrame
  })
  const conceptIds = new Set(concepts.map((c) => c.id))
  const shards = new Map<string, NeighborRow[]>()
  let withTwo = 0
  let withCore = 0
  const queued = new Set<string>()
  // 整池对齐一次（引擎 0.6.15 起）：结果与对每一篇调 `alignStudyFrames` 逐字相同，只是快。种子按作品键排好再交进去，返回的先后与交进去的相同。
  const sorted = [...frames].sort((a, b) => (a.work_id < b.work_id ? -1 : 1))
  const pooled = alignStudyFramePool(sorted, concepts, { limit: NEIGHBOR_LIMIT })
  // 作品键重复时整池入口会先去重，行数就对不上：宁可让导出失败，也不悄悄少写一行（调用方 buildExport 交进来的作品键本来就不重复）
  if (pooled.length !== sorted.length || pooled.some((nb, i) => nb.seed !== sorted[i])) throw new Error(`neighbors: ${sorted.length} frames in, ${pooled.length} neighborhoods out (duplicate work ids?)`)
  for (const nb of pooled) {
    const seed = nb.seed
    if ((['subject', 'intervention', 'comparison', 'outcome'] as const).filter((s) => seed.slots[s].length > 0).length >= 2) withTwo++
    if (nb.counts.core > 0) withCore++
    // 只数被别的论文的同议题点名的（每篇原始研究都会把自己列进自己的队列，那一条没有信息量）
    for (const q of nb.queue) if (q !== seed.work_id) queued.add(q)
    const path = neighborPath(seed.work_id)
    shards.set(path, [...(shards.get(path) ?? []), compactNeighborhood(nb, conceptIds)])
  }
  const meta = [...shards.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, rows]) => ({ path, works: rows.length, sha256: sha256(Buffer.from(serializeNeighbors(rows), 'utf8')) }))
  return { shards, index: { format: NEIGHBOR_FORMAT, counts: { works: frames.length, with_two_groups: withTwo, with_core: withCore, queued: queued.size }, limit: NEIGHBOR_LIMIT, shards: meta } }
}
