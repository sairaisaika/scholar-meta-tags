/**
 * 结构闸第一道：词表自身成不成形——概念（id、上下位、停用与替代）、研究设计的取值、受控标签词表。
 * 都是纯函数，喂什么查什么；不读文件，也不管账本与导出（那是另外三道闸）。
 */
import { EVIDENCE_STUDY_DESIGNS, checkConceptHierarchy, normalizeTag } from 'scholar-meta'
import type { EvidenceConcept } from 'scholar-meta'
import type { Vocab } from './store.js'
import { shown } from './check-rules.js'
import type { Problem } from './check-rules.js'

/** 词表检查（纯函数，给测试直接喂概念） */
export function checkConcepts(concepts: readonly EvidenceConcept[]): Problem[] {
  const out: Problem[] = []
  const ids = new Map<string, EvidenceConcept>()
  for (const c of concepts) {
    if (!c || typeof c.id !== 'string') { out.push({ where: 'vocab/concepts', what: 'concept without id' }); continue }
    if (ids.has(c.id)) out.push({ where: c.id, what: 'duplicate concept id' })
    ids.set(c.id, c)
    if (!/^c:[a-z_]+\/[a-z0-9-]+$/.test(c.id)) out.push({ where: c.id, what: 'id should look like c:<facet>/<slug>' })
    if (c.id.split('/')[0] !== `c:${c.facet}`) out.push({ where: c.id, what: `id facet does not match facet field (${c.facet ?? 'no value given'})` })
    if (c.status === 'deprecated' && !c.replaced_by) out.push({ where: c.id, what: 'deprecated concept needs replaced_by' })
    if (c.replaced_by && !concepts.some((x) => x.id === c.replaced_by)) out.push({ where: c.id, what: `replaced_by points to unknown ${c.replaced_by}` })
  }
  for (const c of concepts) {
    for (const b of c.broader ?? []) if (!ids.has(b)) out.push({ where: c.id, what: `broader points to unknown ${b}` })
    // 无环且深度 ≤ 3：沿 broader 走，走到第 4 层或回到自己就报
    const depth = (id: string, seen: string[]): number => {
      if (seen.includes(id)) { out.push({ where: c.id, what: `broader cycle through ${id}` }); return Infinity }
      const node = ids.get(id)
      if (!node || node.broader.length === 0) return 0
      return 1 + Math.max(...node.broader.map((b) => depth(b, [...seen, id])))
    }
    const d = depth(c.id, [])
    if (Number.isFinite(d) && d > 3) out.push({ where: c.id, what: `broader chain deeper than 3 (${d})` })
  }
  // 研究框架要的另外两条（引擎的词表校验）：上位不许跨分面；一个写法只能指向一个概念（标签不带分面，同一个词在两个分面里分不清该进哪一组）
  for (const i of checkConceptHierarchy(concepts)) {
    if (i.code === 'cross_facet_broader') out.push({ where: i.concept_id, what: `broader is in another facet: ${i.detail}` })
    if (i.code === 'ambiguous_alias') out.push({ where: i.concept_id, what: `label or alias already used by another concept: ${i.detail}` })
  }
  return out
}

export function checkFacets(facets: { facets: Record<string, { values: string[] }> }): Problem[] {
  const design = facets.facets.design?.values ?? []
  const same = design.length === EVIDENCE_STUDY_DESIGNS.length && design.every((v, i) => v === EVIDENCE_STUDY_DESIGNS[i])
  return same ? [] : [{ where: 'vocab/facets.json', what: `design.values must equal EVIDENCE_STUDY_DESIGNS exactly (${JSON.stringify(EVIDENCE_STUDY_DESIGNS)})` }]
}

/** 词表自身的问题：键必须已归一、显示名归一后等于键、别名能归一、同一个写法不能指向两个标签 */
export function checkTagVocabulary(tags: Vocab['tags']): Problem[] {
  const out: Problem[] = []
  const owner = new Map<string, string>()
  for (const [key, v] of Object.entries(tags.tags)) {
    const where = `vocab/tags.json:${key}`
    if (normalizeTag(key) !== key) out.push({ where, what: 'tag key is not in normalised form' })
    if (!v || typeof v.label !== 'string' || normalizeTag(v.label) !== key) { out.push({ where, what: 'label must normalise to the tag key' }); continue }
    if (!Array.isArray(v.aliases)) { out.push({ where, what: 'aliases must be an array' }); continue }
    for (const raw of [key, ...v.aliases]) {
      const k = typeof raw === 'string' ? normalizeTag(raw) : null
      if (!k) { out.push({ where, what: `alias cannot be normalised: ${shown(raw)}` }); continue }
      const prev = owner.get(k)
      if (prev && prev !== key) out.push({ where, what: `"${k}" is also a spelling of "${prev}"` })
      owner.set(k, key)
    }
  }
  return out
}
