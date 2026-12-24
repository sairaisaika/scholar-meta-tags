/**
 * 导出这一趟怎么跑：读仓库 → `buildExport` 算 → 写 `export/v1/*` 与旁路文件 → 用引擎读回自检。导出、重放、读摘要三个命令都走这里。
 * 这个文件只管读、写、自检的先后；每个文件里放什么在 `export-core.ts`，命令行参数与退出码在 `scripts/export.ts`。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readCommunityExport } from 'scholar-meta'
import { buildCandidates, loadCandidates, serializeCandidates, type CandidatesExport } from './candidates.js'
import { buildExport, serializeNeighbors, serializeShard, serializeSuggestions } from './export-core.js'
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

export function writeExport(outDir: string, files: ExportFiles, extra: { ledger?: Ledger; quality?: QualityReport; candidates?: CandidatesExport } = {}): void {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(join(outDir, 'works'), { recursive: true })
  for (const [path, works] of files.shards) writeFileSync(join(outDir, path), serializeShard(works), 'utf8')
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(files.manifest, null, 2)}\n`, 'utf8')
  writeFileSync(join(outDir, 'frames.json'), `${JSON.stringify(files.frames)}\n`, 'utf8')
  writeFileSync(join(outDir, 'bindings.json'), `${JSON.stringify(files.bindings)}\n`, 'utf8')
  writeFileSync(join(outDir, 'concepts.json'), `${JSON.stringify(files.concepts)}\n`, 'utf8')
  writeFileSync(join(outDir, 'queues.json'), `${JSON.stringify(files.queues, null, 2)}\n`, 'utf8')
  // 模型建议旁路文件：标注页打开某一篇时只取那一片；不在引擎契约里
  mkdirSync(join(outDir, 'suggestions'), { recursive: true })
  for (const [path, rows] of files.suggestions.shards) writeFileSync(join(outDir, path), serializeSuggestions(rows), 'utf8')
  writeFileSync(join(outDir, 'suggestions.json'), `${JSON.stringify(files.suggestions.index, null, 2)}\n`, 'utf8')
  // 同议题旁路文件：每篇的研究框架与三圈邻居（引擎算的，只圈研究、不合并数字）；不在引擎契约里
  mkdirSync(join(outDir, 'neighbors'), { recursive: true })
  for (const [path, rows] of files.neighbors.shards) writeFileSync(join(outDir, path), serializeNeighbors(rows), 'utf8')
  writeFileSync(join(outDir, 'neighbors.json'), `${JSON.stringify(files.neighbors.index, null, 2)}\n`, 'utf8')
  if (extra.ledger) writeFileSync(join(outDir, 'ledger.json'), `${JSON.stringify(extra.ledger, null, 2)}\n`, 'utf8')
  if (extra.quality) writeFileSync(join(outDir, 'quality.json'), `${JSON.stringify(extra.quality, null, 2)}\n`, 'utf8')
  // 候选数字旁路文件：模型从摘要读出、未经核对；永不进结果行、永不汇总（scripts/lib/candidates.ts）
  if (extra.candidates) writeFileSync(join(outDir, 'candidates.json'), serializeCandidates(extra.candidates), 'utf8')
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
