/**
 * 批量入口：把 `imports/*.json` 里的贡献包（引擎的 `EvidenceTagContribution`：一个模型给一批论文打的标签）写成模型层断言。
 * ─────────────────────────────────────────────────────────────────────────────
 * 这个文件只管「包从哪里读、写到哪、补名片、打印」；验形、与账本比、生成要写的断言这些规则在 `scripts/lib/import-core.ts`。
 * 校验全部交给引擎 `validateTagContribution`（与单篇建议同一套清洗：归一、置信门槛、去重、上限）。
 *   · 模型层永不计票：这些断言不进裁决、不进导出的作品分片；它们出现在导出的旁路文件 `suggestions/`（作品页标明「模型建议、不计票」）
 *     与质量评估里（`pnpm evaluate`）。要计票的断言只能经 issue、按账号进来。
 *   · **`imports/` 里的包就是每个模型当前的回答，账本记历史。** 包里的一条是模型对一篇的完整回答，入库时整组写进来；
 *     每个（模型, 作品）只有最后写进来的那一组生效（`currentModelTags`）。入库时拿包里的回答与账本里当前生效的那一组比
 *     （回答指纹：标签键与置信度）：一样 ⇒ 一行不写（同一包重跑、换大小写写法重报、换了版本但这一篇的回答没变，都不写）；
 *     不一样 ⇒ 整组写进来，旧的行留在账本里不动。所以答案变了、改回从前的答案，都会生效。模型对某篇不再回答时旧的那组仍留着（不能撤回）。
 *   · 同一个模型不许有两个包回答同一篇（否则两个回答每天轮流生效；作品键按名片的别名认同一篇）：后一个包整包拒绝。
 *   · 包只放在 `imports/` 这一层；本仓打标签器的模型 id 只有它自己生成的文件能用。
 *   · 文件名只用字母、数字、`.`、`_`、`-`，以小写 `.json` 结尾；`imports/` 里除了 `README.md` 每个文件都当作包（扩展名不对的也报，不跳过）；
 *     模型 id 不能占用仓里已有的非贡献包模型（样本脚本用的那些）；版本不许有控制字符；包里不许有邮箱（试运行就拦）。
 *   · 整包不成形（不是 JSON、没有合法的模型 id 与版本）⇒ 这一包整个拒绝，并且这次运行什么都不写、退出码 1（坏包留在 `imports/` 里
 *     会让每次运行都报警，直到有人把它拿走）；拒绝时除了代码再说一句原因。包里个别条目坏的逐条报、其余照常入库：
 *     每个坏条目一行（第几条、哪一篇、为什么），收下的条目里没收下的标签也点名。作品键要是三种之一、值也成形（`isWorkKey`）。
 *   · 名片：`--cards <n>` 时给还没有快照的作品问 OpenAlex，最多 n 篇；问不成就先不存（外部源失败 ≠ 没有这篇），下次再补。
 * 用法：`pnpm bulk [--dry-run] [--cards <n>] [--all] [--root <dir>]`。`--dry-run` 只验不写（PR 的检查与写入前的自检用）；`--all` 把逐条说明全印出来。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseWorkRef } from 'scholar-meta'
import { createOpenAlex } from './lib/openalex.js'
import type { OpenAlex } from './lib/openalex.js'
import { REPO_ROOT, appendAssertions, appendWork, cardSnapshot, findWork, listFiles, loadAssertions, loadConfig, loadWorks } from './lib/store.js'
import type { WorkSnapshot } from './lib/store.js'
import { workCanon } from './lib/export-core.js'
import { checkSources, importRulesOf, planAssertions, replayLedger } from './lib/import-core.js'
import type { PackageReport, PackageSource } from './lib/import-core.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

export interface ImportDeps {
  root?: string
  dry?: boolean
  now?: () => Date
  /** 给没有快照的作品补名片：最多几篇（缺省 0 ＝ 不出网） */
  cards?: number
  openalex?: OpenAlex | null
  log?: (s: string) => void
  /** 逐条说明全部印出来（缺省每个包最多印 `MAX_DETAIL_LINES` 行，余下的只说还有几行） */
  allDetails?: boolean
}

/** `imports/` 里的包：除了这一层的 README.md，每个文件都当作一个包来看——扩展名不对的也报出来，不悄悄跳过 */
function packagesIn(root: string): PackageSource[] {
  const importsDir = join(root, 'imports')
  const sources: PackageSource[] = []
  for (const file of listFiles(importsDir)) {
    const rel = relative(importsDir, file).split('\\').join('/')
    if (rel === 'README.md') continue
    sources.push({ file: `imports/${rel}`, rel, read: () => readFileSync(file, 'utf8') })
  }
  return sources
}

export async function runImport(deps: ImportDeps = {}): Promise<{ packages: PackageReport[]; added: number; cards: number; files: string[] }> {
  const root = deps.root ?? REPO_ROOT
  const log = deps.log ?? ((s: string) => console.log(s))
  const now = (deps.now ?? (() => new Date()))()
  const config = loadConfig(root)
  const ledger = loadAssertions(root).assertions
  // 重放账本 → 逐包验形 → 与账本里当前生效的那一组比，生成要写的断言（三步都在规则库里）
  const state = replayLedger(ledger, workCanon(loadWorks(root)))
  const { reports: packages, good } = checkSources(state, packagesIn(root), importRulesOf(config))
  const { fresh, touchedWorks } = planAssertions(state, good, now)

  const files: string[] = []
  let cards = 0
  const refusedAny = packages.some((p) => p.refused)
  if (!deps.dry && !refusedAny) {
    // 分批写，让分片上限按批生效（一批约 2000 行）
    for (let i = 0; i < fresh.length; i += 2000) {
      const f = appendAssertions(fresh.slice(i, i + 2000), now, root)
      if (f && !files.includes(f)) files.push(f)
    }
    const want = Math.max(0, Math.floor(deps.cards ?? 0))
    if (want > 0 && deps.openalex) {
      const works = loadWorks(root)
      for (const workId of [...touchedWorks].sort()) {
        if (cards >= want) break
        if (findWork(works, workId)) continue
        const ref = parseWorkRef(workId)
        if (!ref) continue
        const r = await deps.openalex.fetchCard(ref)
        if (r.kind === 'error') { log(`⚠️ 名片没问成（${workId}），先不存；下次再补`); continue }
        const c = r.kind === 'found' ? r.card : null
        const snapshot: WorkSnapshot = cardSnapshot(workId, c, now.toISOString())
        const f = appendWork(snapshot, root)
        works.set(workId, snapshot)
        if (!files.includes(f)) files.push(f)
        cards++
      }
    }
  }
  for (const p of packages) {
    if (p.refused) { log(`❌ ${p.file}：整包拒绝（${p.refused}）——${p.reason ?? ''}`); continue }
    log(`${p.file}：模型 ${p.tagger!.id}@${p.tagger!.version} · ${p.works} 篇 · ${p.suggestions} 条建议 · ${deps.dry ? '将新增' : refusedAny ? '有包被拒、这次没写；本来会新增' : '新增'} ${p.added} · 已有 ${p.existing} · 逐条问题 ${p.issues.length} · 丢弃 ${Object.values(p.dropped).reduce((a, b) => a + b, 0)}`)
    const printed = deps.allDetails ? p.details : p.details.slice(0, MAX_DETAIL_LINES)
    for (const line of printed) log(`  · ${line}`)
    if (printed.length < p.details.length) log(`  … 另有 ${p.details.length - printed.length} 行没印（加 --all 全部印出）`)
  }
  if (packages.length === 0) log('imports/ 里没有贡献包')
  // 有整包被拒时这次什么都没写：added 如实为 0（各包报告里的 added 仍是「本来会写几条」）
  return { packages, added: !deps.dry && refusedAny ? 0 : fresh.length, cards, files }
}

const MAX_DETAIL_LINES = 100

const USAGE = `用法：pnpm bulk [--dry-run] [--cards <n>] [--all] [--root <目录>]
  把 imports/ 里的贡献包验形后写成模型层的记录（永不计票）。有一个包整包被拒 ⇒ 这次什么都不写，退出码 1。
  --dry-run  只验不写（开 PR 之前在本机先跑这一条）
  --cards    给还没有名片的作品向外部索引补名片，最多 n 篇（要出网；缺省 0 ＝ 不出网）
  --all      逐条问题全部印出来（缺省每个包最多印 ${MAX_DETAIL_LINES} 行）
  读的环境变量：OPENALEX_API_KEY（可选，只有 --cards 用）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const root = argValue(argv, '--root') ?? REPO_ROOT
  const dry = argv.includes('--dry-run')
  const cards = Number(argValue(argv, '--cards') ?? 0)
  const r = await runImport({
    root, dry, cards: Number.isFinite(cards) ? cards : 0, allDetails: argv.includes('--all'),
    openalex: cards > 0 ? createOpenAlex({ apiKey: env.OPENALEX_API_KEY, log: (m, d) => console.error(m, d) }) : null,
  })
  if (env.GITHUB_OUTPUT && existsSync(env.GITHUB_OUTPUT)) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(env.GITHUB_OUTPUT, `changed=${r.files.length > 0 ? 'true' : 'false'}\n`)
  }
  return r.packages.some((p) => p.refused) ? 1 : 0
}

runMain(import.meta.url, main)
