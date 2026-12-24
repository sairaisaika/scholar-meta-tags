/**
 * 冷启动书架：按 `config/seeds.json` 每主题两次列表请求（被引最高 take 篇；近两年 recent 篇），每条经引擎 `workCardOf` → `publicWorkCard`
 * 写 `data/works/`；每篇写模型层建议断言（`openalex-primary-topic`：主主题名作标签；`smt-vocab-keywords`：每个关键词一条，最多 5 条），
 * 更新 `data/sample.json`（书架没变就不改）。模型断言永不计票（只作页面「建议」）。
 * 先把全部主题问完再写盘：任何一个主题没问成 ⇒ 一个文件都不写、打印是哪个主题、退出码 1（没问成 ≠ 没有研究；也不留写了一半的状态）。
 * 用法：`pnpm sample [--root <dir>]`；环境 `OPENALEX_API_KEY`（可选）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeTag } from 'scholar-meta'
import type { EvidenceAnnotation, EvidenceWorkCard } from 'scholar-meta'
import { createOpenAlex } from './lib/openalex.js'
import type { OpenAlex } from './lib/openalex.js'
import { REPO_ROOT, annotationId, appendAssertions, appendWork, loadAssertions, loadWorks, paths, readJson, writeJson } from './lib/store.js'
import type { WorkSnapshot } from './lib/store.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

export interface Seeds { filters?: string; topics: Array<{ id: string; name: string; take: number; recent: number }> }
export const MAX_KEYWORDS = 5

/** 名片的作品键：优先 DOI，其次 OpenAlex 编号 */
export const workKeyOfCard = (c: EvidenceWorkCard): string | null => (c.doi ? `doi:${c.doi}` : c.id ? c.id : null)

/** 一张名片 → 名片快照（摘要置空；别名是它的其他键）。没有可用的作品键 ⇒ null */
export function snapshotOf(card: EvidenceWorkCard, at: string): WorkSnapshot | null {
  const workId = workKeyOfCard(card)
  if (!workId) return null
  const aliases = [card.id, card.doi ? `doi:${card.doi}` : null, card.pmid ? `pmid:${card.pmid}` : null].filter((k): k is string => !!k && k !== workId)
  return { work_id: workId, aliases: [...new Set(aliases)].sort(), card: { ...card, abstract: null }, snapshot_at: at, snapshot_source: 'openalex' }
}

/** 一张名片 → 快照 + 模型建议断言（纯函数） */
export function sampleOf(card: EvidenceWorkCard, topic: { id: string; name: string }, at: string, modelVersion: string): { snapshot: WorkSnapshot; assertions: EvidenceAnnotation[] } | null {
  const snapshot = snapshotOf(card, at)
  if (!snapshot) return null
  const workId = snapshot.work_id
  const assertions: EvidenceAnnotation[] = []
  const suggest = (modelId: string, tag: string, note: string) => {
    const key = normalizeTag(tag)
    if (!key) return
    const base = {
      work_id: workId, kind: 'tag' as const, op: 'add' as const, subject: `tag:${key}`,
      by: { kind: 'model' as const, id: modelId, tier: 'model' as const, model_version: modelVersion },
      payload: { kind: 'tag' as const, tag }, source: { sample: topic.id, form: 'sample/1' },
    }
    assertions.push({ id: annotationId(base), at, ...base, note, supersedes: null })
  }
  const primary = card.topics[0]
  if (primary) suggest('openalex-primary-topic', primary.display_name, 'openalex.primary_topic')
  for (const k of card.keywords.slice(0, MAX_KEYWORDS)) suggest('smt-vocab-keywords', k, 'openalex.keywords')
  return { snapshot, assertions }
}

export interface SampleDeps { root?: string; openalex: OpenAlex; now?: () => Date; log?: (s: string) => void }

export async function runSample(deps: SampleDeps): Promise<{ offline: boolean; works: number; assertions: number; unchanged?: boolean }> {
  const root = deps.root ?? REPO_ROOT
  const log = deps.log ?? ((s: string) => console.log(s))
  const now = (deps.now ?? (() => new Date()))()
  const at = now.toISOString()
  const version = at.slice(0, 10)
  const seeds = readJson<Seeds & { _comment?: string }>(paths(root).seeds)
  const works = loadWorks(root)
  const existingIds = new Set(loadAssertions(root).assertions.map((a) => a.id))
  const sinceYear = now.getUTCFullYear() - 2
  // 第一步：只问、不写。全部主题都问成了才动盘——中途没问成就整次作废，免得留下「名片与断言写了、书架没更新」的半成品
  const fetched: Array<{ topic: Seeds['topics'][number]; cards: EvidenceWorkCard[] }> = []
  const failed = (what: string) => {
    log(`⚠️ OpenAlex 没问成（${what}）：这次一个文件都不写，已经问到的 ${fetched.length} 个主题也不写（外部源失败 ≠ 没有研究）；等外部索引恢复后重跑`)
    return { offline: true, works: 0, assertions: 0 }
  }
  for (const topic of seeds.topics) {
    const tid = topic.id.replace(/^openalex:/, '')
    const base = `primary_topic.id:${tid}${seeds.filters ? `,${seeds.filters}` : ''}`
    const top = await deps.openalex.listCards(base, topic.take)
    if (top === null) return failed(topic.id)
    const recent = topic.recent > 0 ? await deps.openalex.listCards(`${base},publication_year:>${sinceYear}`, topic.recent) : []
    if (recent === null) return failed(`${topic.id} 近两年`)
    fetched.push({ topic, cards: [...top, ...recent] })
  }
  // 第二步：写盘
  const sample: { generated_at: string; topics: Array<{ id: string; name: string; works: string[] }> } = { generated_at: at, topics: [] }
  let added = 0
  let newAssertions = 0
  for (const { topic, cards } of fetched) {
    const keys: string[] = []
    for (const card of cards) {
      // 期刊封面、目录之类的记录（OpenAlex 的 paratext）不是论文，不进书架
      if (card.publication_type === 'paratext') continue
      const s = sampleOf(card, topic, at, version)
      if (!s) continue
      if (!keys.includes(s.snapshot.work_id)) keys.push(s.snapshot.work_id)
      if (!works.has(s.snapshot.work_id)) { appendWork(s.snapshot, root); works.set(s.snapshot.work_id, s.snapshot); added++ }
      const fresh = s.assertions.filter((a) => !existingIds.has(a.id))
      if (fresh.length > 0) {
        appendAssertions(fresh, now, root)
        for (const a of fresh) existingIds.add(a.id)
        newAssertions += fresh.length
      }
    }
    sample.topics.push({ id: topic.id, name: topic.name, works: keys })
  }
  // 书架没变（名片、断言、主题列表都与上次相同）就不改 sample.json，免得每周只为时间戳开一个 PR
  const previous = existsSync(paths(root).sample) ? readJson<{ topics?: unknown }>(paths(root).sample) : null
  const unchanged = added === 0 && newAssertions === 0 && previous !== null && JSON.stringify(previous.topics) === JSON.stringify(sample.topics)
  if (!unchanged) writeJson(paths(root).sample, { _comment: '打样书架：由 sample 工作流生成（种子主题 → 作品键列表）。', ...sample })
  log(unchanged ? `样本：书架没变，不改任何文件（${sample.topics.length} 个主题）` : `样本：新增 ${added} 张名片、${newAssertions} 条模型建议断言，${sample.topics.length} 个主题`)
  return { offline: false, works: added, assertions: newAssertions, unchanged }
}

/** 入口。退出码：0 ＝ 全部主题都问成了（写了，或书架没变）；1 ＝ 有主题没问成，这次一个文件都没写。`fetchImpl` 供测试注入 */
const USAGE = `用法：pnpm sample [--root <目录>]
  冷启动书架：按 config/seeds.json 的主题向外部索引取名片（不取摘要），写名片、模型层建议与 data/sample.json。要出网。
  任何一个主题没问成 ⇒ 一个文件都不写，退出码 1。
  读的环境变量：OPENALEX_API_KEY（可选）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const root = argValue(argv, '--root') ?? REPO_ROOT
  const r = await runSample({ root, openalex: createOpenAlex({ apiKey: env.OPENALEX_API_KEY, log: (m, d) => console.error(m, d), ...(fetchImpl ? { fetch: fetchImpl } : {}) }) })
  return r.offline ? 1 : 0
}

runMain(import.meta.url, main)
