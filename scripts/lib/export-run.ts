/**
 * 导出这一趟怎么跑：读仓库 → `buildExport` 算 → 写 `export/v1/*` 与旁路文件 → 用引擎读回自检。导出、重放、读摘要三个命令都走这里。
 * 这个文件只管读、写、自检的先后，以及导出文件清单（`EXPORT_FILES`：有哪些文件、各自怎么写出、重放时怎么比）；
 * 每个文件里放什么在 `export-core.ts`（同议题旁路文件在 `export-neighbors.ts`），命令行参数与退出码在 `scripts/export.ts`。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readCommunityExport } from 'scholar-meta'
import { buildCandidates, loadCandidates, serializeCandidates, type CandidatesExport } from './candidates.js'
import { buildExport, serializeShard, serializeSuggestions } from './export-core.js'
import { serializeNeighbors } from './export-neighbors.js'
import type { ExportFiles } from './export-core.js'
import { REPO_ROOT, ledgerOf, loadActors, loadAssertions, loadBlocklist, loadConfig, loadGold, loadReference, loadRoles, loadVocab, loadWorks, policyOf } from './store.js'
import type { Ledger } from './store.js'
import { evaluateQuality } from './quality-core.js'
import type { QualityReport } from './quality-core.js'

export interface ExportOptions {
  root?: string
  out?: string
  maintainers?: string[]
  repository?: string
  now?: Date
  sourceCommit?: string | null
  log?: (s: string) => void
}

function gitHead(root: string): string | null {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null } catch { return null }
}

/** 维护者登录名：参数 > 环境变量 > roles.json（maintainer）经 actors.jsonl 反查 */
export function maintainerLogins(root: string, explicit: string[] | undefined, env: NodeJS.ProcessEnv): string[] {
  if (explicit && explicit.length > 0) return explicit
  const fromEnv = (env.SMT_MAINTAINERS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (fromEnv.length > 0) return fromEnv
  const actors = loadActors(root)
  return Object.entries(loadRoles(root)).filter(([, r]) => r === 'maintainer').map(([id]) => actors.get(id)?.login).filter((s): s is string => !!s)
}

/** 读仓库、算导出、写文件；回写出的文件清单与自检问题 */
export function runExport(opts: ExportOptions = {}): { files: ExportFiles; outDir: string; issues: Array<{ code: string; path: string }> } {
  const root = opts.root ?? REPO_ROOT
  const outDir = resolve(root, opts.out ?? 'export/v1')
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  const { assertions, bad } = loadAssertions(root)
  if (bad.length > 0) throw new Error(`断言文件有坏行：${bad.map((b) => `${b.file}:${b.line}`).join(', ')}`)
  const files = buildExport({
    assertions,
    works: loadWorks(root),
    policy: policyOf(config),
    blocklist: loadBlocklist(root),
    facets: vocab.facets,
    concepts: vocab.concepts,
    vocabBindings: vocab.bindings,
    label: config.export.label,
    repository: opts.repository ?? (process.env.GITHUB_REPOSITORY ? `https://github.com/${process.env.GITHUB_REPOSITORY}` : ''),
    maintainers: maintainerLogins(root, opts.maintainers, process.env),
    generated_at: (opts.now ?? new Date()).toISOString(),
    source_commit: opts.sourceCommit === undefined ? gitHead(root) : opts.sourceCommit,
    stale_days: config.queue.stale_days,
  })
  // 旁路文件（不在引擎契约里，宿主的读取函数不看）：账本摘要、质量表、模型建议。都由仓库内容确定，所以重放比对也核到它们
  const cand = loadCandidates(root, new Set(files.export.works.map((w) => w.work_id)))
  if (cand.problems.length > 0) throw new Error(`候选数字文件有问题：${cand.problems.slice(0, 5).map((p) => `${p.file} ${p.where} ${p.code}`).join(', ')}`)
  writeExport(outDir, files, {
    ledger: ledgerOf(root), quality: evaluateQuality(assertions, loadGold(root).rows, files.export.works, loadReference(root).rows, loadBlocklist(root)),
    candidates: buildCandidates(cand.files, files.concepts),
  })
  const issues = selfCheck(files)
  return { files, outDir, issues }
}

/** 旁路内容：不是 `buildExport` 算的，由调用方另给；没给的那几行不写 */
export interface ExportExtra { ledger?: Ledger; quality?: QualityReport; candidates?: CandidatesExport }

/**
 * 导出文件清单里的一行。两种：
 *   · 单个文件——`path` 是它在导出目录里的路径，`text` 给出整份文本（末尾换行、带不带缩进都在这里定）；
 *     `optional` 的行在这一趟没有内容可写时（`text` 回 `null`）不写；`comparable` 写明重放时比什么，不写就是逐字节比。
 *   · 一组分片——`dir` 是目录名，`shards` 给出每一片的路径（带目录）与文本；目录总是建，哪怕一片都没有。分片一律逐字节比。
 */
export type ExportFileEntry =
  | { path: string; optional?: true; text: (files: ExportFiles, extra: ExportExtra) => string | null; comparable?: (text: string) => string }
  | { dir: string; shards: (files: ExportFiles) => Array<[path: string, text: string]> }

/** manifest 去掉与内容无关、每次或每个环境都可能不同的几项再比：生成时间、提交、仓库地址与维护者名单（后两项来自运行环境） */
export function comparableManifest(text: string): string {
  const m = JSON.parse(text) as Record<string, unknown>
  delete m.generated_at
  delete m.source_commit
  delete m.repository
  delete m.maintainers
  return JSON.stringify(m)
}

/** queues 去掉按时刻算的 stale_pending 再比 */
function comparableQueues(text: string): string { const q = JSON.parse(text) as Record<string, unknown>; delete q.stale_pending; return JSON.stringify(q) }

const shardsOf = <T>(shards: ReadonlyMap<string, T>, text: (rows: T) => string): Array<[string, string]> =>
  [...shards].map(([path, rows]) => [path, text(rows)])

/**
 * 导出文件清单：导出目录里有哪些文件、各自怎么写出、重放时怎么比。写出（`writeExport`）与重放比对（`comparable`）都照这张表走，
 * 测试核对导出目录与它一一对应（`scripts/export.test.ts`）。加一个导出文件＝在这里加一行。
 * 前六行是引擎契约里的文件（宿主的读取函数读它们）；后面的是旁路文件，不在引擎契约里，宿主的读取函数不看。
 */
export const EXPORT_FILES: readonly ExportFileEntry[] = [
  { dir: 'works', shards: (f) => shardsOf(f.shards, serializeShard) },
  { path: 'manifest.json', text: (f) => `${JSON.stringify(f.manifest, null, 2)}\n`, comparable: comparableManifest },
  { path: 'frames.json', text: (f) => `${JSON.stringify(f.frames)}\n` },
  { path: 'bindings.json', text: (f) => `${JSON.stringify(f.bindings)}\n` },
  { path: 'concepts.json', text: (f) => `${JSON.stringify(f.concepts)}\n` },
  { path: 'queues.json', text: (f) => `${JSON.stringify(f.queues, null, 2)}\n`, comparable: comparableQueues },
  // 模型建议旁路文件：标注页打开某一篇时只取那一片
  { dir: 'suggestions', shards: (f) => shardsOf(f.suggestions.shards, serializeSuggestions) },
  { path: 'suggestions.json', text: (f) => `${JSON.stringify(f.suggestions.index, null, 2)}\n` },
  // 同议题旁路文件：每篇的研究框架与三圈邻居（引擎算的，只圈研究、不合并数字）
  { dir: 'neighbors', shards: (f) => shardsOf(f.neighbors.shards, serializeNeighbors) },
  { path: 'neighbors.json', text: (f) => `${JSON.stringify(f.neighbors.index, null, 2)}\n` },
  { path: 'ledger.json', optional: true, text: (_f, extra) => (extra.ledger ? `${JSON.stringify(extra.ledger, null, 2)}\n` : null) },
  { path: 'quality.json', optional: true, text: (_f, extra) => (extra.quality ? `${JSON.stringify(extra.quality, null, 2)}\n` : null) },
  // 候选数字旁路文件：模型从摘要读出、未经核对；永不进结果行、永不汇总（scripts/lib/candidates.ts）
  { path: 'candidates.json', optional: true, text: (_f, extra) => (extra.candidates ? serializeCandidates(extra.candidates) : null) },
]

/** 清空输出目录，照清单逐行写出 */
export function writeExport(outDir: string, files: ExportFiles, extra: ExportExtra = {}, entries: readonly ExportFileEntry[] = EXPORT_FILES): void {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  for (const entry of entries) {
    if ('dir' in entry) {
      mkdirSync(join(outDir, entry.dir), { recursive: true })
      for (const [path, text] of entry.shards(files)) writeFileSync(join(outDir, path), text, 'utf8')
      continue
    }
    const text = entry.text(files, extra)
    if (text !== null) writeFileSync(join(outDir, entry.path), text, 'utf8')
  }
}

/** 重放时按文件决定比什么：清单上写了 `comparable` 的照它（manifest 去掉时间与提交；queues 去掉按时刻算的 stale_pending）；其余逐字节 */
export function comparable(path: string, text: string, entries: readonly ExportFileEntry[] = EXPORT_FILES): string {
  const entry = entries.find((e) => 'path' in e && e.path === path)
  return entry && 'path' in entry && entry.comparable ? entry.comparable(text) : text
}

/** 用写出的内容（重新解析字节）走引擎读回：契约、形状、摘要都由引擎说了算 */
export function selfCheck(files: ExportFiles): Array<{ code: string; path: string }> {
  const shards = [...files.shards.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, works]) => serializeShard(works).split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown))
  const r = readCommunityExport(JSON.parse(JSON.stringify(files.manifest)), shards, {
    bindings: JSON.parse(JSON.stringify(files.bindings)), concepts: JSON.parse(JSON.stringify(files.concepts)), frames: JSON.parse(JSON.stringify(files.frames)),
  })
  if (!r.ok) return r.issues
  const issues: Array<{ code: string; path: string }> = [...r.issues]
  if (r.value.works.length !== files.manifest.counts.works) issues.push({ code: 'count_mismatch', path: 'manifest.counts.works' })
  return issues
}
