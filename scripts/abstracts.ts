/**
 * 读摘要的流程（本地、由会话跑）。三步，各一条命令：
 *
 *   pnpm abstracts prepare <design|roles|effects> [--model claude-haiku-5-5] [--batch 70] [--limit N] [--works ids.json] [--all]
 *     选作品（默认只选这个模型还没读过的：包里有的，加上本机回执里记着「读过、没出条目」的）→ 从 OpenAlex 临时取摘要 → 在 `local/abstract-runs/<kind>-<时间>/` 写分批文件、
 *     提示词（仓里 `prompts/abstract-<kind>.txt` 原样）、词表清单、抽查样本（种子 7、40 篇）和一页 READ-ME（怎么派读的模型）。
 *     选法：design ＝ 有名片的作品；roles ＝ 分组里有干预的作品；effects ＝ 被别的论文的同组点名、还没抽数字的原始研究。
 *   （会话照 READ-ME 派便宜的模型读各批、派更强的模型不看答案读抽查样本，回答写成 batch-<k>-out.json / batch-audit-out.json）
 *   pnpm abstracts audit <运行目录>      抽查：读的模型对参照（参照也是模型），结果写进 audit.json
 *   pnpm abstracts discard <运行目录>    放弃这次运行：删掉带摘要的文件，不出包
 *   pnpm abstracts build <运行目录>      出包：design / roles → imports/，effects → data/model-candidates/；
 *                                         同一模型同一版本已有的包按作品合并；写回执 receipt.json；**删掉所有带摘要的文件**并核对删干净了。
 *
 * 运行目录在 `local/` 下（整个目录不进仓）。包里只有名字、数字与摘要的 sha256，不存摘要。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { EVIDENCE_CONTRACT_VERSION } from 'scholar-meta'
import {
  ABSTRACT_KINDS, ABSTRACT_TASKS, AUDIT_SEED, AUDIT_SIZE, MIN_ABSTRACT, abstractFromInverted, auditSample, mergeByWork, promptVersion,
  vocabText, type AbstractKind, type AbstractPacking, type AbstractTask, type PackInput, type RunItem, type TagPackage,
} from './lib/abstract-runs.js'
import type { CandidateFile } from './lib/candidates.js'
import { runExport } from './lib/export-run.js'
import { REPO_ROOT, listFiles, loadVocab, loadWorks, sha256 } from './lib/store.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown
const write = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`, 'utf8')

/** 两种去处各自的目录（相对仓根） */
const PACK_DIR: Record<AbstractPacking['into'], string> = { package: 'imports', candidates: join('data', 'model-candidates') }

/** 这个模型（任何版本）已经读过的作品 */
export function alreadyRead(root: string, kind: AbstractKind): Set<string> {
  const id = ABSTRACT_TASKS[kind].modelId
  const out = new Set<string>()
  const dir = join(root, PACK_DIR[ABSTRACT_TASKS[kind].pack.into])
  for (const f of listFiles(dir, (n) => n.startsWith(`${id}-`) && n.endsWith('.json'))) for (const it of ((json(f) as { items?: Array<{ work_id: string }> }).items ?? [])) out.add(it.work_id)
  // 读过却没出条目的（没有摘要、摘要里没有数）：本机运行目录里的回执记着，下一轮不再取
  const runs = join(root, 'local', 'abstract-runs')
  if (existsSync(runs)) for (const d of readdirSync(runs)) {
    const r = join(runs, d, 'receipt.json')
    if (!existsSync(r)) continue
    const receipt = json(r) as { model?: string; read?: string[] }
    if (receipt.model === id) for (const w of receipt.read ?? []) out.add(w)
  }
  return out
}

/** 按读法选作品（不含已经读过的，除非 --all） */
export function selectWorks(root: string, kind: AbstractKind): string[] {
  const works = loadWorks(root)
  const { select } = ABSTRACT_TASKS[kind]
  if (select.from === 'cards') return [...works.values()].filter((w) => w.card).map((w) => w.work_id).sort()
  // roles / effects 要分组结果：导出到临时目录读同议题旁路文件
  const out = join(tmpdir(), `smt-abstract-select-${process.pid}`)
  try {
    const { files } = runExport({ root, out, sourceCommit: null })
    const picked = new Set<string>()
    for (const rows of files.neighbors.shards.values()) for (const r of rows) for (const w of select.pick(r)) picked.add(w)
    return [...picked].sort()
  } finally { rmSync(out, { recursive: true, force: true }) }
}

/** 从 OpenAlex 临时取摘要（每次 50 篇）；取不到的当作没有摘要（模型照提示词回 null），不当成「没有研究」 */
export async function fetchAbstracts(openalexIds: Map<string, string>, f: typeof fetch = fetch): Promise<{ abstracts: Map<string, string>; failed: number; notReturned: number }> {
  const ids = [...openalexIds.keys()].sort()
  const abstracts = new Map<string, string>()
  let failed = 0, notReturned = 0
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50)
    const url = `https://api.openalex.org/works?per-page=50&select=id,abstract_inverted_index&filter=openalex:${chunk.join('|')}`
    type Page = { results?: Array<{ id?: string; abstract_inverted_index?: unknown }> }
    const get = async (): Promise<Page | null> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await f(url, { headers: { accept: 'application/json', 'user-agent': 'evidence-tagging-client' } })
          if (res.ok) return (await res.json()) as Page
        } catch { /* 再试 */ }
        await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1)))
      }
      return null
    }
    const body = await get()
    if (!body) { failed += chunk.length; continue }
    const seen = new Set<string>()
    for (const w of body.results ?? []) {
      const oa = String(w.id ?? '').split('/').pop() ?? ''
      const wid = openalexIds.get(oa)
      if (wid) { seen.add(oa); abstracts.set(wid, abstractFromInverted(w.abstract_inverted_index)) }
    }
    // 外部索引没有返回的（合并、改了 id）：不当成「没有摘要」，单独计数
    notReturned += chunk.filter((id) => !seen.has(id)).length
  }
  return { abstracts, failed, notReturned }
}

function readMe(dir: string, kind: AbstractKind, batches: number, model: string): string {
  const reader = (k: string) => `Follow the instructions in ${dir}/prompt.txt exactly, with <dir> = ${dir} and <k> = ${k}. Read prompt.txt first.`
  return [
    `# 读摘要：${kind}（${ABSTRACT_TASKS[kind].modelId}，${model}）`, '',
    `这个目录里有摘要原文：不要复制、不要引用、不要提交。出包（\`pnpm abstracts build ${dir}\`）会把它们删掉。`, '',
    '## 1. 派读的模型（便宜的模型，每批一个，并行）', '',
    ...Array.from({ length: batches }, (_, k) => `- 批 ${k}：\`${reader(String(k))}\``), '',
    '## 2. 派参照（更强的模型，不看读的模型的回答）', '',
    `- \`${reader('audit')} Read only prompt.txt${ABSTRACT_TASKS[kind].vocab ? ', vocab.txt' : ''} and batch-audit.json; do not open any other file in that folder.\``, '',
    '## 3. 抽查与出包', '',
    `- \`pnpm abstracts audit ${dir}\``,
    `- \`pnpm abstracts build ${dir}\`（之后照常 \`pnpm bulk --dry-run\`、\`pnpm check\`，开 PR）`, '',
  ].join('\n')
}

export async function prepare(root: string, kind: AbstractKind, opts: { model: string; batch: number; limit: number | null; works: string[] | null; all: boolean; out?: string }, f: typeof fetch = fetch) {
  if (!Number.isInteger(opts.batch) || opts.batch < 1 || opts.batch > 500) throw new Error('--batch 要是 1–500 的整数')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(opts.model)) throw new Error('--model 只能用字母、数字、点、下划线、连字符')
  if (opts.limit !== null && !(Number.isInteger(opts.limit) && opts.limit >= 0)) throw new Error('--limit 要是非负整数')
  const prompt = readFileSync(join(root, 'prompts', `abstract-${kind}.txt`), 'utf8')
  const read = opts.all ? new Set<string>() : alreadyRead(root, kind)
  let ids = (opts.works ?? selectWorks(root, kind)).filter((w) => !read.has(w))
  if (opts.limit !== null) ids = ids.slice(0, opts.limit)
  const works = loadWorks(root)
  const oa = new Map<string, string>()
  for (const w of ids) { const id = works.get(w)?.card?.id; if (id?.startsWith('openalex:')) oa.set(id.slice(9), w) }
  const { abstracts, failed, notReturned } = await fetchAbstracts(oa, f)
  const items: RunItem[] = ids.map((w) => {
    const a = abstracts.get(w) ?? ''
    return { work_id: w, title: works.get(w)?.card?.title ?? '', publication_type: works.get(w)?.card?.publication_type ?? null, abstract: a, abstract_sha256: sha256(a) }
  })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)
  const dir = assertRunDir(root, opts.out ?? join(root, 'local', 'abstract-runs', `${kind}-${stamp}`))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'prompt.txt'), prompt, 'utf8')
  if (ABSTRACT_TASKS[kind].vocab) writeFileSync(join(dir, 'vocab.txt'), vocabText(loadVocab(root).concepts), 'utf8')
  const batches = Math.ceil(items.length / opts.batch)
  for (let k = 0; k < batches; k++) write(join(dir, `batch-${k}.json`), items.slice(k * opts.batch, (k + 1) * opts.batch))
  write(join(dir, 'batch-audit.json'), auditSample(items))
  write(join(dir, 'hashes.json'), Object.fromEntries(items.map((x) => [x.work_id, x.abstract_sha256])))
  const run = { kind, model_id: ABSTRACT_TASKS[kind].modelId, version: promptVersion(opts.model, prompt), created: new Date().toISOString(), works: items.length, with_abstract: items.filter((x) => x.abstract.length >= MIN_ABSTRACT).length, fetch_failed: failed, not_returned: notReturned, no_openalex_id: ids.length - oa.size, batches, audit: { seed: AUDIT_SEED, size: AUDIT_SIZE } }
  write(join(dir, 'run.json'), run)
  writeFileSync(join(dir, 'READ-ME.md'), readMe(dir, kind, batches, opts.model), 'utf8')
  return { dir, run }
}

const answersOf = (dir: string) => {
  const out: Record<string, unknown> = {}
  for (const n of readdirSync(dir).filter((x) => /^batch-\d+-out\.json$/.test(x)).sort()) Object.assign(out, json(join(dir, n)) as Record<string, unknown>)
  return out
}

/** 运行记录里的任务名 → 任务表里的那一行。表里没有的（手改过、或是别的版本写的）直接说出来，不当成别的任务处理 */
function taskOf(name: unknown): AbstractTask {
  if (typeof name !== 'string' || !Object.hasOwn(ABSTRACT_TASKS, name)) throw new Error(`run.json 里的任务名不认识：${String(name)}（认识的：${ABSTRACT_KINDS.join('、')}）`)
  return ABSTRACT_TASKS[name as AbstractKind]
}

export function audit(dir: string, root: string = REPO_ROOT) {
  dir = assertRunDir(root, dir)
  const run = json(join(dir, 'run.json')) as { kind: AbstractKind }
  const task = taskOf(run.kind)
  const refFile = join(dir, 'batch-audit-out.json')
  if (!existsSync(refFile)) throw new Error('没有参照的回答（batch-audit-out.json）')
  const ans = answersOf(dir), ref = json(refFile) as Record<string, unknown>
  const score = task.score(ans, ref)
  const result = { kind: run.kind, reference_is_a_model: true, seed: AUDIT_SEED, score }
  write(join(dir, 'audit.json'), result)
  return result
}

/** 带摘要的文件：分批输入与抽查样本 */
const abstractFiles = (dir: string) => readdirSync(dir).filter((x) => /^batch-(\d+|audit)\.json$/.test(x))

/** 运行目录必须在 `local/` 下：带摘要的文件不能落进会被提交的目录 */
export function assertRunDir(root: string, dir: string): string {
  const d = resolve(dir), base = resolve(root, 'local') + '/'
  if (!d.startsWith(base)) throw new Error(`运行目录要在 ${base} 下（带摘要的文件不能落进会被提交的目录）：${d}`)
  return d
}

/** 放弃一次运行：删掉带摘要的文件（不出包，不记「读过」） */
export function discard(root: string, dir: string) {
  const d = assertRunDir(root, dir)
  const removed = abstractFiles(d)
  for (const n of removed) rmSync(join(d, n))
  return { discarded: d, removed }
}

/** 与已有的那份合好，回一个写下去的动作。已有的在这里就读进来：它坏了当场停（那时摘要还在），不等摘要删了才发现 */
function mergeInto<I extends { work_id: string }, F extends { items: I[] }>(target: string, fresh: F): () => void {
  if (!existsSync(target)) return () => { if (fresh.items.length > 0) write(target, fresh) }
  let old: F
  try { old = json(target) as F } catch { throw new Error(`已有的 ${target} 不是合法的 JSON；摘要留着，修好它再 build`) }
  if (!Array.isArray(old?.items)) throw new Error(`已有的 ${target} 里没有 items；摘要留着，修好它再 build`)
  if (fresh.items.length === 0) return () => {}
  const merged = { ...old, items: mergeByWork(old.items, fresh.items) }
  return () => write(target, merged)
}

/**
 * 按去处算出要写的东西：写到哪、报告、怎么写（`writeOut` 留到摘要删干净之后再调）。只按「装成什么」分两支，不按任务名分。
 * 同一版本已有的文件：只按作品合并条目，文件头不动；没有新条目就不改文件。
 */
function packOutput(
  root: string, run: { version: string; model_id: string }, pack: AbstractPacking, input: PackInput,
): { target: string; report: { packaged: number }; writeOut: () => void } {
  if (pack.into === 'candidates') {
    const r = pack.build(input)
    const target = join(root, PACK_DIR.candidates, `${run.model_id}-${run.version}.json`)
    return { target, report: r.report, writeOut: mergeInto(target, r.file) }
  }
  const r = pack.build(input)
  const target = join(root, PACK_DIR.package, `${run.model_id}-${run.version}-001.json`)
  return { target, report: r.report, writeOut: mergeInto(target, r.pkg) }
}

/**
 * 出包。先核对全部输入（每批都有回答、回答覆盖了这一批的每一篇、提示词一致），核对不过就停、摘要留着（修好再 build，或 discard）；
 * 核对过了：算出包 → 建好目标目录 → 删摘要并核对删干净（用摘要原文的片段在剩下的每个文件里找）→ 写包与回执。
 * 回执的 read 只记「有摘要、模型也回答了」的作品——没取到摘要的、模型漏掉的下一轮照样会选。
 */
export function build(root: string, dirArg: string) {
  const dir = assertRunDir(root, dirArg)
  if (existsSync(join(dir, 'receipt.json'))) throw new Error('这次运行已经出过包（receipt.json 在）；要重读请重新 prepare')
  const run = json(join(dir, 'run.json')) as { kind: AbstractKind; version: string; batches: number; model_id: string }
  const task = taskOf(run.kind)
  if (!Number.isInteger(run.batches) || run.batches < 1) throw new Error('run.json 的批数不对')
  const prompt = readFileSync(join(dir, 'prompt.txt'), 'utf8')
  if (prompt !== readFileSync(join(root, 'prompts', `abstract-${run.kind}.txt`), 'utf8')) throw new Error('运行目录里的提示词与 prompts/ 里的不一致')
  // 每批的回答要是一个对象、键正好是这一批的作品
  const inputs: RunItem[] = []
  const ans: Record<string, unknown> = {}
  for (let k = 0; k < run.batches; k++) {
    const batch = json(join(dir, `batch-${k}.json`)) as RunItem[]
    inputs.push(...batch)
    const outFile = join(dir, `batch-${k}-out.json`)
    if (!existsSync(outFile)) throw new Error(`第 ${k} 批还没有回答（batch-${k}-out.json）；摘要留着，补上再 build，或 discard`)
    let out: unknown
    try { out = json(outFile) } catch { throw new Error(`第 ${k} 批的回答不是合法的 JSON；摘要留着，重读这一批再 build`) }
    if (!out || typeof out !== 'object' || Array.isArray(out)) throw new Error(`第 ${k} 批的回答不是 {作品键: 回答} 的对象`)
    const want = batch.map((x) => x.work_id).sort(), got = Object.keys(out).sort()
    const missing = want.filter((w) => !(w in (out as object))), extra = got.filter((w) => !want.includes(w))
    if (missing.length || extra.length) throw new Error(`第 ${k} 批的回答与输入对不上：漏了 ${missing.length} 篇、多了 ${extra.length} 篇；重读这一批再 build`)
    Object.assign(ans, out)
  }
  const hashes = json(join(dir, 'hashes.json')) as Record<string, string>
  const abstracts: Record<string, string> = Object.fromEntries(inputs.map((x) => [x.work_id, x.abstract]))
  const vocab = task.vocab ? readFileSync(join(dir, 'vocab.txt'), 'utf8') : ''
  // 先在内存里算好，再删摘要，最后写文件
  const input: PackInput = { answers: ans, abstracts, hashes, vocab, version: run.version, contract: EVIDENCE_CONTRACT_VERSION }
  const { target, report, writeOut } = packOutput(root, run, task.pack, input)
  const auditResult = existsSync(join(dir, 'audit.json')) ? json(join(dir, 'audit.json')) : null
  // 先把去处的目录建好再删摘要：建不成就停在这里、摘要留着——删了才发现写不进去，就得重新取摘要、重新付模型的钱
  try { mkdirSync(dirname(target), { recursive: true }) } catch (e) {
    throw new Error(`包的目标目录建不成（${dirname(target)}）：${e instanceof Error ? e.message : String(e)}；摘要留着，修好再 build`)
  }
  // 删摘要，再用摘要原文的片段在剩下的每个文件里找（模型留下的草稿、别的键名都算）
  const probes = Object.values(abstracts).filter((a) => a.length >= MIN_ABSTRACT).flatMap((a) => [a.slice(0, 60), a.slice(Math.floor(a.length / 2), Math.floor(a.length / 2) + 60)])
  for (const n of abstractFiles(dir)) rmSync(join(dir, n))
  const leftover = readdirSync(dir).filter((n) => { const text = readFileSync(join(dir, n), 'utf8'); return probes.some((p) => text.includes(p)) })
  if (leftover.length) throw new Error(`这些文件里还有摘要原文：${leftover.join(', ')}；删掉它们再 build（包还没写）`)
  writeOut()
  const read = Object.keys(ans).filter((w) => (abstracts[w] ?? '').length >= MIN_ABSTRACT && ans[w] !== null).sort()
  const receipt = { kind: run.kind, model: run.model_id, version: run.version, written: report.packaged > 0 ? target.slice(root.length + 1) : null, report, audit: auditResult, read, abstracts_deleted: true, built: new Date().toISOString() }
  write(join(dir, 'receipt.json'), receipt)
  return receipt
}

const USAGE = `用法：pnpm abstracts prepare <design|roles|effects> [--model <模型名>] [--batch 70] [--limit N] [--works ids.json] [--all] [--out <目录>] [--root <目录>]
      pnpm abstracts audit <运行目录>     抽查：读的模型对参照，结果写进 audit.json
      pnpm abstracts build <运行目录>     出包（design / roles → imports/，effects → data/model-candidates/），并删掉所有带摘要的文件
      pnpm abstracts discard <运行目录>   放弃这次运行：删掉带摘要的文件，不出包
  prepare 会出网（向外部索引临时取摘要），运行目录在 local/ 下，不进仓。
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const root = argValue(argv, '--root') ? resolve(argValue(argv, '--root')!) : REPO_ROOT
  const [cmd, arg] = argv
  try {
    if (cmd === 'prepare' && (ABSTRACT_KINDS as readonly string[]).includes(arg ?? '')) {
      const worksFile = argValue(argv, '--works')
      const r = await prepare(root, arg as AbstractKind, {
        model: argValue(argv, '--model') ?? 'claude-haiku-5-5', batch: Number(argValue(argv, '--batch') ?? 70),
        limit: argValue(argv, '--limit') ? Number(argValue(argv, '--limit')) : null, works: worksFile ? (json(resolve(worksFile)) as string[]) : null, all: argv.includes('--all'),
        ...(argValue(argv, '--out') ? { out: argValue(argv, '--out')! } : {}),
      })
      console.log(`准备好了：${r.dir}\n${r.run.works} 篇（有摘要 ${r.run.with_abstract}，取摘要失败 ${r.run.fetch_failed}、外部索引没返回 ${r.run.not_returned}、没有外部索引 id ${r.run.no_openalex_id}），${r.run.batches} 批；版本 ${r.run.version}。照 READ-ME.md 派读的模型。`)
      return 0
    }
    if (cmd === 'audit' && arg) { console.log(JSON.stringify(audit(resolve(arg), root), null, 1)); return 0 }
    if (cmd === 'discard' && arg) { console.log(JSON.stringify(discard(root, resolve(arg)), null, 1)); return 0 }
    if (cmd === 'build' && arg) { console.log(JSON.stringify(build(root, resolve(arg)), null, 1)); return 0 }
  } catch (e) { console.error(`❌ ${e instanceof Error ? e.message : String(e)}`); return 1 }
  console.error(USAGE)
  return 2
}

runMain(import.meta.url, main)
