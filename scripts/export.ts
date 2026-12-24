/**
 * 导出：读全部断言与名片 → `buildExport` → 写 `export/v1/*`（含旁路文件 `ledger.json`、`quality.json`、`suggestions.json` 与 `suggestions/`）
 * → 用引擎 `readCommunityExport` 读回自检（issues 非空即失败）。
 * 用法：`pnpm export [--out export/v1] [--maintainers a,b] [--root <dir>]`
 * 维护者登录名：`--maintainers`，否则环境变量 `SMT_MAINTAINERS`（逗号分隔），否则 `config/roles.json` 里 maintainer 的登录名（经 actors.jsonl 反查）。
 * 派生导出不提交回 main（export/ 已 gitignore）。
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readCommunityExport } from 'scholar-meta'
import { buildCandidates, loadCandidates, serializeCandidates, type CandidatesExport } from './lib/candidates.js'
import { buildExport, serializeNeighbors, serializeShard, serializeSuggestions } from './lib/export-core.js'
import type { ExportFiles } from './lib/export-core.js'
import { REPO_ROOT, ledgerOf, loadActors, loadAssertions, loadBlocklist, loadConfig, loadGold, loadReference, loadRoles, loadVocab, loadWorks, policyOf } from './lib/store.js'
import type { Ledger } from './lib/store.js'
import { evaluateQuality } from './lib/quality-core.js'
import type { QualityReport } from './lib/quality-core.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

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

const USAGE = `用法：pnpm export [--out export/v1] [--maintainers a,b] [--root <目录>]
  从账本与名片重算公开文件，写到 --out（缺省 export/v1，整个目录换成新的），再用引擎读回自检；有问题退出码 1。
  --maintainers  维护者的登录名，逗号分隔；不给就读环境变量 SMT_MAINTAINERS，再不然按 config/roles.json 反查
  读的环境变量：SMT_MAINTAINERS（可选）、GITHUB_REPOSITORY（可选，写进清单的仓库地址）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const maint = argValue(argv, '--maintainers')
  const { files, outDir, issues } = runExport({
    ...(argValue(argv, '--root') ? { root: resolve(argValue(argv, '--root')!) } : {}),
    ...(argValue(argv, '--out') ? { out: argValue(argv, '--out')! } : {}),
    ...(maint ? { maintainers: maint.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
  })
  const c = files.manifest.counts
  console.log(`导出到 ${outDir}：${c.works} 篇作品 · ${c.assertions} 条断言 · ${c.contributors} 位贡献者 · accepted ${c.accepted} · pending ${c.pending} · disputed ${c.disputed} · ${c.frames} 个 frame · ${files.manifest.shards.length} 个分片`)
  if (issues.length > 0) {
    console.error(`读回自检有 ${issues.length} 个问题：`)
    for (const i of issues) console.error(`  - ${i.code} @ ${i.path}`)
    return 1
  }
  console.log('读回自检：零问题')
  return 0
}

runMain(import.meta.url, main)
