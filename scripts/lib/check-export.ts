/**
 * 结构闸第四道：一份导出读不读得回——清单与分片的字节数、校验码、行数对得上，引擎读回零问题，
 * 模型建议、同议题、候选数字三份旁路文件对得上（给了仓根就再与账本、与仓里的候选对账），导出里没有邮箱。
 * 规则登记在 `EXPORT_RULES`，按登记顺序跑。三种分片（作品、模型建议、同议题）共同的核对只写一处（`checkShard`），
 * 报错里各自的名词用参数传。这里不管仓里的数据文件（check-data.ts），也不比清单里的规则参数与统计数（那是 `pnpm replay`）。
 * 与账本对账时「当前生效的模型建议」是有意另数一遍的独立实现，不调导出端的函数——两边用同一段代码就核不出错了。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { readCommunityExport } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { findEmail, listFiles, loadAssertions, loadBlocklist, loadWorks, readJsonl, sha256, workShard } from './store.js'
import type { JsonlLine } from './store.js'
import { buildCandidates, candidatesHash, loadCandidates } from './candidates.js'
import { named } from './check-rules.js'
import type { Problem } from './check-rules.js'

// ── 三种分片共同的核对 ───────────────────────────────────────────────────────────

/** 清单或索引里列的一片 */
interface ShardEntry { path: string; sha256: string; works: number; bytes?: number }
/** 一种分片在报错里的叫法：名词、列着它的那份清单的名字；旁路分片的路径还得是这个样子；只有作品分片的清单记字节数 */
interface ShardKind { noun: string; index: string; pattern?: RegExp; bytes?: true }
const WORK_SHARD: ShardKind = { noun: 'shard', index: 'manifest', bytes: true }
const SUGGESTION_SHARD: ShardKind = { noun: 'suggestion shard', index: 'suggestions.json', pattern: /^suggestions\/[0-9a-f]+\.jsonl$/ }
const NEIGHBOR_SHARD: ShardKind = { noun: 'neighbor shard', index: 'neighbors.json', pattern: /^neighbors\/[0-9a-f]+\.jsonl$/ }

/**
 * 核对一片：在不在（旁路分片先看路径成不成形）→ 字节数（只有作品分片）→ 校验码 → 坏行 → 各自逐行的核对（`rows`）→ 行数。
 * 片不在就只报那一条，`rows` 回 null。
 */
function checkShard<T>(
  dir: string, s: ShardEntry, kind: ShardKind, rows: (rows: JsonlLine<T>[]) => Problem[] = () => [],
): { problems: Problem[]; rows: JsonlLine<T>[] | null } {
  const file = join(dir, s.path)
  const missing = (kind.pattern && !kind.pattern.test(s.path)) || !existsSync(file) || !statSync(file).isFile()
  if (missing) return { problems: [{ where: s.path, what: `${kind.noun} listed in ${kind.index} is missing` }], rows: null }
  const out: Problem[] = []
  const bytes = readFileSync(file)
  if (kind.bytes && bytes.length !== s.bytes) out.push({ where: s.path, what: `bytes ${bytes.length} ≠ ${kind.index} ${s.bytes}` })
  if (sha256(bytes) !== s.sha256) out.push({ where: s.path, what: `sha256 does not match ${kind.index}` })
  const r = readJsonl<T>(file)
  for (const b of r.bad) out.push({ where: `${s.path}:${b.line}`, what: `unparsable JSONL line (${b.error})` })
  out.push(...rows(r.rows))
  if (r.rows.length !== s.works) out.push({ where: s.path, what: `works ${r.rows.length} ≠ ${kind.index} ${s.works}` })
  return { problems: out, rows: r.rows }
}

/** 读导出里的一个 JSON 文件（旁路索引、清单、绑定、概念、框架）：不在、不是 JSON 各报一条 */
function readExportJson<T>(dir: string, name: string): { index: T } | { problems: Problem[] } {
  const indexFile = join(dir, name)
  if (!existsSync(indexFile)) return { problems: [{ where: name, what: 'missing (the export always writes it, even when empty)' }] }
  try { return { index: JSON.parse(readFileSync(indexFile, 'utf8')) as T } } catch { return { problems: [{ where: name, what: 'not JSON' }] } }
}

/** 读一份列着分片的文件（清单、旁路索引）：另查形状撑得住往下核对——是对象、`shards` 是一列、每片写了路径 */
function readShardIndex<T extends { shards?: Array<{ path: string }> }>(dir: string, name: string): { index: T } | { problems: Problem[] } {
  const loaded = readExportJson<T | null>(dir, name)
  if ('problems' in loaded) return loaded
  const { index } = loaded
  const shards: unknown = index !== null && typeof index === 'object' && !Array.isArray(index) ? (index.shards === undefined ? [] : index.shards) : null
  const ok = Array.isArray(shards) && shards.every((s: { path?: unknown } | null) => typeof s?.path === 'string')
  return ok ? { index: index! } : { problems: [{ where: name, what: 'not in the expected shape (an object whose shards each have a path)' }] }
}

/** 旁路文件的目录里，索引没列的文件 */
function unlistedFiles(dir: string, kind: 'suggestions' | 'neighbors', listed: ReadonlySet<string>): Problem[] {
  const out: Problem[] = []
  for (const f of listFiles(join(dir, kind))) {
    const rel = `${kind}/${relative(join(dir, kind), f).split('\\').join('/')}`
    if (!listed.has(rel)) out.push({ where: rel, what: `file is not listed in ${kind}.json` })
  }
  return out
}

// ── 同议题旁路文件 ───────────────────────────────────────────────────────────────

interface NeighborRow {
  work_id?: unknown; seed?: { work_id?: unknown }; counts?: Record<string, number>; truncated?: unknown; neighbors?: unknown
  map?: { i?: unknown[]; o?: unknown[]; cells?: unknown[] }; terms?: unknown
}

/** 同议题的一行：形状、放没放对片、没列出的篇数、是不是出现过（`seen` 跨片记着见过的作品） */
function checkNeighborRow(row: JsonlLine<NeighborRow>, s: ShardEntry, seen: Set<string>): Problem[] {
  const out: Problem[] = []
  const nb = row.value
  const okNeighbors = Array.isArray(nb?.neighbors) && (nb.neighbors as Array<{ w?: unknown; m?: unknown; r?: unknown }>).every((x) => typeof x?.w === 'string' && typeof x.m === 'string' && /^[ebnuc]{5}$/.test(x.m) && (x.r === 'core' || x.r === 'near' || x.r === 'related'))
  const iN = Array.isArray(nb?.map?.i) ? nb.map.i.length : -1
  const oN = Array.isArray(nb?.map?.o) ? nb.map.o.length : -1
  const okMap = Array.isArray(nb?.map?.cells) && (nb.map.cells as unknown[]).every((c) => Array.isArray(c) && c.length === 3 && Number.isInteger(c[0]) && Number.isInteger(c[1]) && (c[0] as number) >= 0 && (c[0] as number) < iN && (c[1] as number) >= 0 && (c[1] as number) < oN && Number.isInteger(c[2]) && (c[2] as number) > 0)
  if (typeof nb?.work_id !== 'string' || nb.seed?.work_id !== nb.work_id || typeof nb.counts !== 'object' || !okNeighbors || !okMap || typeof nb.terms !== 'object') return [{ where: `${s.path}:${row.line}`, what: 'bad neighbor row' }]
  // 页面按作品键的哈希找片：行放错片，页面会说成「没有」
  if (`neighbors/${workShard(nb.work_id)}.jsonl` !== s.path) out.push({ where: `${s.path}:${row.line}`, what: `work ${nb.work_id} belongs in neighbors/${workShard(nb.work_id)}.jsonl` })
  const total = ['core', 'near', 'related'].reduce((n, k) => n + (Number(nb.counts?.[k]) || 0), 0)
  if (nb.truncated !== total - (nb.neighbors as unknown[]).length) out.push({ where: `${s.path}:${row.line}`, what: 'truncated does not match the ring counts' })
  if (seen.has(nb.work_id)) out.push({ where: `${s.path}:${row.line}`, what: `work ${nb.work_id} appears twice` })
  seen.add(nb.work_id)
  return out
}

/**
 * 同议题旁路文件：`neighbors.json` 列的每一片都在、哈希与篇数对得上、目录里没有多余的片；每一行都有种子与三圈计数；
 * 每篇只出现一次。内容由引擎算，这里只核对文件是不是导出写出来的那一份。
 */
export function checkNeighbors(dir: string): Problem[] {
  const loaded = readShardIndex<{ counts?: { works?: number }; shards?: ShardEntry[] }>(dir, 'neighbors.json')
  if ('problems' in loaded) return named('export.neighbors', loaded.problems)
  const { index } = loaded
  const out: Problem[] = []
  const listed = new Set<string>()
  const seen = new Set<string>()
  for (const s of index.shards ?? []) {
    listed.add(s.path)
    out.push(...checkShard<NeighborRow>(dir, s, NEIGHBOR_SHARD, (rows) => rows.flatMap((row) => checkNeighborRow(row, s, seen))).problems)
  }
  out.push(...unlistedFiles(dir, 'neighbors', listed))
  if (seen.size !== index.counts?.works) out.push({ where: 'neighbors.json', what: `counts.works ${index.counts?.works} ≠ ${seen.size} rows in shards` })
  return named('export.neighbors', out)
}

// ── 模型建议旁路文件 ─────────────────────────────────────────────────────────────

interface SuggestionRow { work_id?: unknown; models?: unknown }

/** 模型建议的一片里逐行核对形状；`count` 收这一片的建议条数（不成形的行不算） */
function checkSuggestionRows(rows: JsonlLine<SuggestionRow>[], s: ShardEntry, count: (n: number) => void): Problem[] {
  const out: Problem[] = []
  for (const row of rows) {
    const models = Array.isArray(row.value?.models) ? (row.value.models as Array<{ id?: unknown; tags?: unknown }>) : null
    if (typeof row.value?.work_id !== 'string' || !models || models.some((m) => typeof m?.id !== 'string' || !Array.isArray(m.tags))) { out.push({ where: `${s.path}:${row.line}`, what: 'bad suggestion row' }); continue }
    for (const m of models) count((m.tags as unknown[]).length)
  }
  return out
}

/**
 * 账本里当前生效的模型建议有多少条。这是有意另数一遍的独立实现（不复用导出的代码，备注里回答指纹的读法也是自己的一份，
 * 登记在 repo-hygiene.test.ts 的 `SINGLE_DEFINITIONS` 里）：导出数错了，这里才数得出不一样。
 */
function countLedgerSuggestions(root: string): number {
  // 另数一遍「当前生效的模型建议」：每个（模型, 作品）上，贡献包的行只算最后写进来的那一组（版本与回答指纹相同的），其他来源的行都算；数不同的标签键
  const blocked = new Set(loadBlocklist(root))
  const alias = new Map<string, string>()
  const snapshots = [...loadWorks(root).values()]
  for (const w of snapshots) alias.set(w.work_id, w.work_id)
  for (const w of snapshots) for (const k of w.aliases) if (!alias.has(k)) alias.set(k, w.work_id)
  const groups = new Map<string, EvidenceAnnotation[]>()
  for (const a of loadAssertions(root).assertions) {
    if (a.by?.kind !== 'model' || a.kind !== 'tag' || a.op !== 'add' || a.payload?.kind !== 'tag' || !a.subject.startsWith('tag:') || blocked.has(a.by.id)) continue
    const g = `${a.by.id}\u0000${alias.get(a.work_id) ?? a.work_id}`
    groups.set(g, [...(groups.get(g) ?? []), a])
  }
  let expected = 0
  const answer = (a: EvidenceAnnotation) => /(?:^|;)answer=([0-9a-f]{12})(?:;|$)/.exec(a.note ?? '')?.[1] ?? null
  for (const list of groups.values()) {
    const imported = list.filter((a) => a.source?.form === 'import/1')
    // loadAssertions 已按时间与 id 排好序：最后一条就是最后写进来的那一组的成员
    const last = imported[imported.length - 1]
    const current = (a: EvidenceAnnotation) => !!last && (a.by.model_version ?? null) === (last.by.model_version ?? null) && answer(a) === answer(last)
    expected += new Set(list.filter((a) => a.source?.form !== 'import/1' || current(a)).map((a) => a.subject)).size
  }
  return expected
}

/**
 * 模型建议旁路文件：`suggestions.json` 列的每一片都在、哈希与条数对得上、目录里没有多余的片；
 * 给了仓根就再与账本对账——旁路文件里的建议条数必须等于账本里（模型, 作品, 标签键）的个数（这里另数一遍，不复用导出的代码）。
 */
export function checkSuggestions(dir: string, root?: string): Problem[] {
  type Index = { counts?: { works?: number; suggestions?: number }; shards?: Array<ShardEntry & { suggestions: number }> }
  const loaded = readShardIndex<Index>(dir, 'suggestions.json')
  if ('problems' in loaded) return named('export.suggestions', loaded.problems)
  const { index } = loaded
  const out: Problem[] = []
  const listed = new Set<string>()
  let works = 0
  let suggestions = 0
  for (const s of index.shards ?? []) {
    listed.add(s.path)
    let n = 0
    const shard = checkShard<SuggestionRow>(dir, s, SUGGESTION_SHARD, (rows) => checkSuggestionRows(rows, s, (k) => { n += k }))
    out.push(...shard.problems)
    if (shard.rows === null) continue
    if (n !== s.suggestions) out.push({ where: s.path, what: `suggestions ${n} ≠ suggestions.json ${s.suggestions}` })
    works += shard.rows.length
    suggestions += n
  }
  out.push(...unlistedFiles(dir, 'suggestions', listed))
  if (works !== index.counts?.works) out.push({ where: 'suggestions.json', what: `counts.works ${index.counts?.works} ≠ ${works} rows in shards` })
  if (suggestions !== index.counts?.suggestions) out.push({ where: 'suggestions.json', what: `counts.suggestions ${index.counts?.suggestions} ≠ ${suggestions} in shards` })
  if (root) {
    const expected = countLedgerSuggestions(root)
    const what = `ledger has ${expected} current model tag suggestions, the export shows ${suggestions}`
    if (expected !== suggestions) out.push({ where: 'suggestions.json', what, rule: 'export.suggestions-ledger' })
  }
  return named('export.suggestions', out)
}

// ── 导出目录 ─────────────────────────────────────────────────────────────────────

interface Manifest { shards?: Array<ShardEntry & { bytes: number }> }
/** 一份读进来的导出：清单、作品分片（核对出的问题与读出的行）、引擎读回的结果；`root` 给了才与仓里的东西对账 */
interface ExportRun {
  dir: string
  root: string | undefined
  shardProblems: Problem[]
  read: ReturnType<typeof readCommunityExport>
  /** 绑定、概念、框架三个文件里不在、不是 JSON、不是一列的 */
  extraProblems: Problem[]
}
export interface ExportRule { id: string; check(run: ExportRun): Problem[] }

/** 候选数字旁路文件：在不在；与仓里的候选重算出来的逐字节相同。概念表读不到（清单引擎不认、概念文件坏了）就无从重算：不比，免得把人引去查候选文件 */
function checkCandidatesFile(run: ExportRun & { root: string }): Problem[] {
  const f = join(run.dir, 'candidates.json')
  if (!existsSync(f)) return [{ where: 'candidates.json', what: 'missing' }]
  if (!run.read.ok || run.extraProblems.some((p) => p.where === 'concepts.json')) return []
  const expected = buildCandidates(loadCandidates(run.root, new Set(loadWorks(run.root).keys())).files, run.read.value.concepts)
  if (sha256(readFileSync(f)) !== candidatesHash(expected)) return [{ where: 'candidates.json', what: 'does not match data/model-candidates' }]
  return []
}

/** 引擎读回的问题；引擎不认这份清单时再加一条 */
function readbackProblems(read: ExportRun['read']): Problem[] {
  const out: Problem[] = read.issues.map((i) => ({ where: `export:${i.path}`, what: i.code }))
  if (!read.ok) out.push({ where: 'export', what: 'readCommunityExport refused the manifest' })
  return out
}

/** 导出读回的规则，按登记顺序跑（问题清单的先后由它定） */
export const EXPORT_RULES: readonly ExportRule[] = [
  { id: 'export.shards', check: (run) => run.shardProblems },
  { id: 'export.readback', check: (run) => readbackProblems(run.read) },
  { id: 'export.extras', check: (run) => run.extraProblems },
  { id: 'export.suggestions', check: (run) => checkSuggestions(run.dir, run.root) },
  { id: 'export.neighbors', check: (run) => checkNeighbors(run.dir) },
  { id: 'export.candidates', check: (run) => (run.root ? checkCandidatesFile({ ...run, root: run.root }) : []) },
  {
    id: 'export.email',
    check: (run) => listFiles(run.dir).filter((f) => findEmail(readFileSync(f, 'utf8')))
      .map((f) => ({ where: relative(run.dir, f), what: 'looks like an email address' })),
  },
]

/** 读进一份导出：清单、清单列的每个作品分片（顺手核对）、绑定与概念与框架三个文件，交给引擎读回。
 * 那三个文件导出总会写：不在、不是 JSON、不是一列都点名报；一列里的每一条成不成形归引擎管 */
function openExport(dir: string, root: string | undefined, manifest: Manifest): ExportRun {
  const shardProblems: Problem[] = []
  const shards: unknown[] = []
  for (const s of manifest.shards ?? []) {
    const shard = checkShard(dir, s, WORK_SHARD)
    shardProblems.push(...shard.problems)
    if (shard.rows !== null) shards.push(shard.rows.map((x) => x.value))
  }
  const extraProblems: Problem[] = []
  const extra = (name: string): unknown => {
    const loaded = readExportJson<unknown>(dir, name)
    if ('index' in loaded && Array.isArray(loaded.index)) return loaded.index
    extraProblems.push(...('problems' in loaded ? loaded.problems : [{ where: name, what: 'not a list' }]))
    return undefined
  }
  const read = readCommunityExport(manifest, shards, { bindings: extra('bindings.json'), concepts: extra('concepts.json'), frames: extra('frames.json') })
  return { dir, root, shardProblems, read, extraProblems }
}

/** 导出目录：读回零问题 + 分片哈希对得上 + 模型建议旁路文件对得上（给了仓根就与账本对账） */
export function checkExport(dir: string, root?: string, rules: readonly ExportRule[] = EXPORT_RULES): Problem[] {
  const manifestFile = join(dir, 'manifest.json')
  if (!existsSync(manifestFile)) return [{ where: dir, what: 'manifest.json missing', rule: 'export.manifest' }]
  const manifest = readShardIndex<Manifest>(dir, 'manifest.json')
  if ('problems' in manifest) return named('export.manifest', manifest.problems)
  const run = openExport(dir, root, manifest.index)
  return rules.flatMap((rule) => named(rule.id, rule.check(run)))
}
