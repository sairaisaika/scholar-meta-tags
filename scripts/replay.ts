/**
 * 重放：全部断言从头重跑导出到临时目录，与 Pages 上的（或 `--against <dir>`）逐文件比对 sha256；
 * `manifest.json` 只比 `generated_at` / `source_commit` / `repository` / `maintainers` 以外的部分（前两项每次不同，后两项取自运行环境），`queues.json` 不比按时刻算的 `stale_pending`。不一致 ⇒ 用 GitHub API 开 issue（标签 `replay`）；远端 `manifest.json` 整个拉不到 ⇒ 这次不比对、不开 issue、退出码 0。
 * 另算「互相认可比例异常」：两账号互相 endorse 对方提出的 subject ≥ 5 次，且各占自己全部认可的 ≥ 80%，写进输出（`replay.json` 与 issue）。
 * 没有比对对象（没给 `--against` / `--pages`，环境里也没有 `GH_REPO`）⇒ 只重放、明说这次没比（报告里 `compared: false`），不说「一致」。
 * 用法：`pnpm replay [--against <dir>] [--pages <url>] [--root <dir>] [--no-issue]`；环境 `GH_TOKEN`、`GH_REPO`。
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { EvidenceAnnotation } from 'scholar-meta'
import { createGitHub } from './lib/github.js'
import type { GitHub } from './lib/github.js'
import { REPO_ROOT, listFiles, loadAssertions, sha256 } from './lib/store.js'
import { runExport } from './lib/export-run.js'
import { argValue, argValueStrict, runMain, showHelp } from './lib/cli.js'

/** 远端单个文件最多读几次、首个间隔多少毫秒（之后线性加长） */
export const REMOTE_ATTEMPTS = 3
export const REMOTE_RETRY_MS = 3000

export interface FileDiff { path: string; local: string | null; remote: string | null }

/** manifest 去掉与内容无关、每次或每个环境都可能不同的几项再比：生成时间、提交、仓库地址与维护者名单（后两项来自运行环境） */
export function comparableManifest(text: string): string {
  const m = JSON.parse(text) as Record<string, unknown>
  delete m.generated_at
  delete m.source_commit
  delete m.repository
  delete m.maintainers
  return JSON.stringify(m)
}

/** 按文件决定比什么：manifest 去掉时间与提交；queues 去掉按时刻算的 stale_pending；其余逐字节 */
export function comparable(path: string, text: string): string {
  if (path === 'manifest.json') return comparableManifest(text)
  if (path === 'queues.json') { const q = JSON.parse(text) as Record<string, unknown>; delete q.stale_pending; return JSON.stringify(q) }
  return text
}

/** 本地导出目录 vs 远端读取函数（远端缺的文件 remote 为 null） */
export async function diffExports(localDir: string, remote: (path: string) => Promise<string | null>): Promise<FileDiff[]> {
  const diffs: FileDiff[] = []
  const files = listFiles(localDir).map((f) => f.slice(localDir.length + 1))
  for (const path of files) {
    const localText = readFileSync(join(localDir, path), 'utf8')
    const remoteText = await remote(path)
    const norm = (t: string | null) => (t === null ? null : sha256(comparable(path, t)))
    const a = norm(localText)
    const b = norm(remoteText)
    if (a !== b) diffs.push({ path, local: a, remote: b })
  }
  return diffs
}

export interface MutualPair { a: string; b: string; a_to_b: number; b_to_a: number; a_share: number; b_share: number }

/** 互相认可：A 对 B 提出的 subject 的 endorse 次数（每人每 subject 只算最新一次） */
export function mutualEndorsements(assertions: readonly EvidenceAnnotation[], opts: { min?: number; share?: number } = {}): MutualPair[] {
  const min = opts.min ?? 5
  const share = opts.share ?? 0.8
  const proposer = new Map<string, string>() // work\0subject → 最新 add 的 by.id
  const sorted = [...assertions].sort((x, y) => (x.at < y.at ? -1 : 1))
  for (const a of sorted) if (a.op === 'add' && a.kind !== 'review' && a.by.kind === 'person') proposer.set(`${a.work_id}\u0000${a.subject}`, a.by.id)
  const latest = new Map<string, EvidenceAnnotation>()
  for (const a of sorted) if (a.kind === 'review' && a.by.kind === 'person') latest.set(`${a.by.id}\u0000${a.work_id}\u0000${a.subject}`, a)
  const counts = new Map<string, Map<string, number>>() // from → to → n
  const totals = new Map<string, number>()
  for (const a of latest.values()) {
    if (a.op !== 'endorse') continue
    const to = proposer.get(`${a.work_id}\u0000${a.subject}`)
    if (!to || to === a.by.id) continue
    const row = counts.get(a.by.id) ?? new Map<string, number>()
    row.set(to, (row.get(to) ?? 0) + 1)
    counts.set(a.by.id, row)
    totals.set(a.by.id, (totals.get(a.by.id) ?? 0) + 1)
  }
  const out: MutualPair[] = []
  for (const [a, row] of counts) {
    for (const [b, ab] of row) {
      if (a >= b) continue
      const ba = counts.get(b)?.get(a) ?? 0
      const aShare = ab / (totals.get(a) ?? 1)
      const bShare = ba / (totals.get(b) ?? 1)
      if (ab >= min && ba >= min && aShare >= share && bShare >= share) out.push({ a, b, a_to_b: ab, b_to_a: ba, a_share: aShare, b_share: bShare })
    }
  }
  return out.sort((x, y) => y.a_to_b + y.b_to_a - (x.a_to_b + x.b_to_a))
}

export interface ReplayDeps {
  root?: string
  against?: string
  pagesUrl?: string | null
  fetch?: typeof fetch
  /** 重试间隔的等待函数（测试注入） */
  sleep?: (ms: number) => Promise<void>
  github?: GitHub | null
  log?: (s: string) => void
}

export async function runReplay(deps: ReplayDeps = {}): Promise<{ diffs: FileDiff[]; mutual: MutualPair[]; issue: number | null; outDir: string; unreachable: boolean; compared: boolean }> {
  const root = deps.root ?? REPO_ROOT
  const log = deps.log ?? ((s: string) => console.log(s))
  const outDir = mkdtempSync(join(tmpdir(), 'smt-replay-'))
  const { files, issues } = runExport({ root, out: outDir, sourceCommit: null })
  if (issues.length > 0) throw new Error(`重放导出读回有问题：${issues.map((i) => `${i.code}@${i.path}`).join(', ')}`)
  let remote: ((path: string) => Promise<string | null>) | null = null
  if (deps.against) {
    const dir = resolve(root, deps.against)
    remote = async (path) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null)
  } else if (deps.pagesUrl) {
    const base = deps.pagesUrl.replace(/\/+$/, '')
    const f = deps.fetch ?? fetch
    // 刚部署完的 CDN 传播窗口里个别文件会短暂 404：缺失或网络失败时隔几秒再试，最多三次
    const once = async (path: string) => { try { const r = await f(`${base}/${path}`); return r.ok ? await r.text() : null } catch { return null } }
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)))
    remote = async (path) => {
      for (let attempt = 0; ; attempt++) {
        const text = await once(path)
        if (text !== null || attempt >= REMOTE_ATTEMPTS - 1) return text
        await sleep(REMOTE_RETRY_MS * (attempt + 1))
      }
    }
  }
  // 远端的 manifest.json 整个拉不到（还没发布过、Pages 没开、网络失败）⇒ 「没问成」不是「不一致」：这次不比对、不开 issue
  const unreachable = remote !== null && (await remote('manifest.json')) === null
  if (unreachable) log('⚠️ 已发布导出拉不到（manifest.json 缺失或网络失败）：这次不比对（外部源失败 ≠ 不一致）')
  // 真的比过才算比过：没有比对对象、或已发布的那份拉不到，都是「这次没比」——差异清单是空的，但不等于一致
  const compared = remote !== null && !unreachable
  const diffs = compared ? await diffExports(outDir, remote!) : []
  const mutual = mutualEndorsements(loadAssertions(root).assertions)
  const report = { replayed_at: new Date().toISOString(), works: files.manifest.counts.works, compared, unreachable, diffs, mutual_endorsements: mutual }
  writeFileSync(join(outDir, 'replay.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  log(JSON.stringify(report, null, 2))
  let issue: number | null = null
  if (deps.github && (diffs.length > 0 || mutual.length > 0)) {
    const body = [
      diffs.length > 0 ? `## 重放与已发布导出不一致 / Replay differs from the published export\n\n${diffs.map((d) => `- \`${d.path}\`：local ${d.local ?? '—'} · published ${d.remote ?? '—'}`).join('\n')}` : '',
      mutual.length > 0 ? `## 互相认可比例异常 / Mutual endorsement anomaly\n\n${mutual.map((m) => `- \`${m.a}\` ⇄ \`${m.b}\`：${m.a_to_b} / ${m.b_to_a}（${(m.a_share * 100).toFixed(0)}% / ${(m.b_share * 100).toFixed(0)}%）`).join('\n')}` : '',
      '_由 replay 工作流生成 / generated by the replay workflow_',
    ].filter(Boolean).join('\n\n')
    issue = await deps.github.createIssue({ title: `replay: ${diffs.length} file(s) differ, ${mutual.length} mutual pair(s)`, body, labels: ['replay'] })
  }
  return { diffs, mutual, issue, outDir, unreachable, compared }
}

const USAGE = `用法：pnpm replay [--against <导出目录>] [--pages <已发布导出的网址>] [--no-issue] [--root <目录>]
  从账本重算一遍导出（写到临时目录），再与一份已有的导出逐文件比对；不一致退出码 1。
  拿什么比：--against 指定的本地目录；否则 --pages 指定的网址；否则由环境变量 GH_REPO 推出的已发布地址。
  三样都没有 ⇒ 这次只重放、没有比对，会明说，不说「一致」。已发布的那份拉不到时同样如实说没比。
  --against 后面没写目录，或那个目录里没有 manifest.json（路径敲错了、还没导出）⇒ 用法错误，退出码 2，不重放。
  本地的 export/v1 不会被自动拿来比——要核它，写 --against export/v1。
  --no-issue  不一致时不开 issue
  读的环境变量：GH_REPO（owner/repo，缺省取 GITHUB_REPOSITORY）、GH_TOKEN（缺省取 GITHUB_TOKEN；有它才会在不一致时开 issue）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const repo = env.GH_REPO ?? env.GITHUB_REPOSITORY ?? null
  const token = env.GH_TOKEN ?? env.GITHUB_TOKEN ?? null
  const rootArg = argValue(argv, '--root')
  const against = argValueStrict(argv, '--against')
  // 本地目录写错不是「外部源没问成」：按用法错误退出，不重放
  if (against === null) { console.error('--against 后面要写导出目录（比如 --against export/v1）\n用法：pnpm replay [--against <导出目录>] [--pages <已发布导出的网址>] [--no-issue] [--root <目录>]（--help 看说明）'); return 2 }
  if (against !== undefined) {
    const manifest = join(resolve(rootArg ? resolve(rootArg) : REPO_ROOT, against), 'manifest.json')
    if (!existsSync(manifest)) { console.error(`--against 指的目录里没有 manifest.json：${dirname(manifest)}\n先出一份导出（pnpm export），或核对路径；相对路径从仓根算起。`); return 2 }
  }
  const pages = argValue(argv, '--pages') ?? (repo ? `https://${repo.split('/')[0]}.github.io/${repo.split('/')[1]}/export/v1` : null)
  const github = argv.includes('--no-issue') || !repo || !token ? null : createGitHub({ token, repo })
  const r = await runReplay({ ...(rootArg ? { root: resolve(rootArg) } : {}), ...(against ? { against } : {}), pagesUrl: against ? null : pages, github })
  if (r.diffs.length > 0) { console.error(`❌ ${r.diffs.length} 个文件与拿来比对的导出不一致${r.issue ? `（已开 issue #${r.issue}）` : ''}`); return 1 }
  console.log(r.compared
    ? `✅ 重放一致；互相认可异常 ${r.mutual.length} 对`
    : r.unreachable
      ? `ℹ️ 已发布导出拉不到，这次只重放不比对；互相认可异常 ${r.mutual.length} 对`
      : `ℹ️ 没有可以比对的导出：这次只重放、没有比对。要比，写 --against <导出目录>（比如先 pnpm export 再 --against export/v1），或 --pages <网址>，或设环境变量 GH_REPO；互相认可异常 ${r.mutual.length} 对`)
  return 0
}

runMain(import.meta.url, main)
