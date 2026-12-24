/**
 * 打标签器的定义（冻结文件）：模型 id、规则版本、词表怎么变成词条、版本号怎么算、读名片的哪些字段、包文件的字节与文件名。
 * 这个文件只管「同一份仓库内容算出哪一套包」；写盘、删旧包、可复现检查、取名片这些流程在 `scripts/tag.ts`，不在这里。
 * ─────────────────────────────────────────────────────────────────────────────
 * **这里任何输出字节变了，都要在同一个提交里重新出贡献包（`pnpm tag`）**——否则 `pnpm tag --check` 不过。
 * 只是搬动、改注释、改名字而输出不变的，不用重出；拿不准就跑 `pnpm tag --check`，它逐字节比。
 *   · 进版本号哈希的：词表词条（`vocabularyEntries` 的结果）、所钉的引擎（`enginePin`）、置信门槛（`config.model_min_confidence`）、
 *     每篇标签上限（`config.import.max_tags_per_work`，没配是 20）、词表文件里可选的 `revision`；前缀里另带规则版本 `TAGGER_RULES`。
 *   · 不进哈希、但决定包文件字节的：一个文件最多几篇（`config.import.max_items_per_package`，只管怎么切文件）、
 *     `taggerInputOf` 读名片的哪些字段（改它要把 `TAGGER_RULES` 加一）、`serializePackage` 的排法。
 *   · 既不进哈希也不进包的：出包的篇数门槛（`pnpm tag --min-works`，只决定这次写不写文件，在 `scripts/tag.ts`）。
 */
import { join } from 'node:path'
import { buildTagContribution, createVocabularyTagger, runTagger } from 'scholar-meta'
import type { EvidenceTagContribution, EvidenceTaggerInput, VocabularyEntry } from 'scholar-meta'
import { REPO_ROOT, canonical, loadConfig, loadVocab, loadWorks, readJson, sha256 } from './store.js'
import type { Vocab, WorkSnapshot } from './store.js'

export const TAGGER_ID = 'smt-vocabulary'
/** 「读名片的哪些字段」这条规则的版本：改 `taggerInputOf` 就加一（版本号随之变，旧包不再参与重算） */
export const TAGGER_RULES = 1

/** 词表 → 打标签器的词条（按键排序）。标签用显示名（归一后就是键），别名里带上键本身 */
export function vocabularyEntries(tags: Vocab['tags']): VocabularyEntry[] {
  return Object.entries(tags.tags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, v]) => ({ tag: v.label, aliases: [key, ...v.aliases] }))
}

/** 本仓钉的引擎（`package.json` 里 scholar-meta 的那一行）：匹配规则在引擎里，引擎一换，同一份词表打出来的也可能不同 */
export const enginePin = (): string => String(readJson<{ dependencies?: Record<string, string> }>(join(REPO_ROOT, 'package.json')).dependencies?.['scholar-meta'] ?? '')

export interface TaggerParams { minConfidence: number; maxTags: number; engine?: string; revision?: number }

/**
 * 版本号：词表内容、所钉的引擎、置信门槛、每篇标签上限，任何一样变了都是新版本。`revision` 是词表文件里可选的那个数，
 * 只为在内容完全一样时也能换一版。（答案变了却没换版本也不要紧：入库按回答指纹比，变了的那一篇会整组重写。）
 */
export const taggerVersion = (entries: readonly VocabularyEntry[], p: TaggerParams): string =>
  `r${TAGGER_RULES}-${sha256(canonical({ entries, engine: p.engine ?? enginePin(), min: p.minConfidence, max: p.maxTags, ...(p.revision ? { revision: p.revision } : {}) })).slice(0, 12)}`

/** 名片快照 → 打标签器的输入（只用仓里存着的字段；没有名片或没有标题 ⇒ null） */
export function taggerInputOf(snapshot: WorkSnapshot): EvidenceTaggerInput | null {
  const c = snapshot.card
  if (!c || typeof c.title !== 'string' || !c.title.trim()) return null
  const primary = c.topics[0]?.display_name
  return { work_id: snapshot.work_id, title: c.title, keywords: [...c.keywords, ...c.mesh], topics: primary ? [primary] : [], language: c.language }
}

export interface TagRun {
  tagger: { id: string; version: string }
  /** 有名片可打的作品数 */
  works: number
  /** 打出至少一个标签的作品（按作品键排序） */
  items: EvidenceTagContribution['items']
  /** 打过、但一个标签都没打出来的作品键（排序）。包里也记着：它们同样是「考虑过的」 */
  untagged: string[]
  suggestions: number
}

/** 给一批名片打标签（纯函数，除了打标签器是异步接口）。`only` 给了就只打这些作品键 */
export async function tagWorks(works: ReadonlyMap<string, WorkSnapshot>, tags: Vocab['tags'], opts: { minConfidence: number; maxTags: number; only?: ReadonlySet<string> }): Promise<TagRun> {
  const entries = vocabularyEntries(tags)
  const tagger = createVocabularyTagger({ entries, id: TAGGER_ID, version: taggerVersion(entries, { minConfidence: opts.minConfidence, maxTags: opts.maxTags, revision: typeof tags.revision === 'number' ? tags.revision : 0 }) })
  const results: Array<{ work_id: string; suggestions: NonNullable<Awaited<ReturnType<typeof runTagger>>>['suggestions'] }> = []
  const untagged: string[] = []
  let n = 0
  for (const workId of [...works.keys()].sort()) {
    if (opts.only && !opts.only.has(workId)) continue
    const input = taggerInputOf(works.get(workId)!)
    if (!input) continue
    n++
    const r = await runTagger(tagger, input, { minConfidence: opts.minConfidence, maxTags: opts.maxTags })
    if (r && r.suggestions.length > 0) results.push({ work_id: workId, suggestions: r.suggestions })
    else untagged.push(workId)
  }
  const pkg = buildTagContribution({ id: tagger.id, version: tagger.version }, results)
  return { tagger: pkg.tagger, works: n, items: pkg.items, untagged, suggestions: pkg.items.reduce((s, i) => s + i.tags.length, 0) }
}

/**
 * 包文件：引擎的贡献包再加一个 `untagged`（考虑过、但没打出标签的作品键；引擎验形时不看它）。
 * 「包里的条目 + untagged」就是这套包考虑过的全部作品：重算只用这些作品的名片，所以之后别的流程新存名片不会让旧包对不上；
 * 把一篇从条目挪进 untagged 也藏不住（重算会给它打出标签）。
 * 已知边界：把一篇从包里**整条**拿掉，它就与「出包之后才存的名片」无法区分——检查不判不一致，只计入「没考虑过」的数。
 */
export type PackageFile = EvidenceTagContribution & { untagged: string[] }

/** 包文件的字节：一篇一行，方便看差异；内容只由词表、参数与考虑过的那些名片决定（不带时间） */
export function serializePackage(pkg: PackageFile): string {
  const head = JSON.stringify({ contract: pkg.contract, tagger: pkg.tagger, untagged: pkg.untagged })
  return `${head.slice(0, -1)},"items":[\n${pkg.items.map((i) => JSON.stringify(i)).join(',\n')}\n]}\n`
}

export const packageName = (version: string, part: number) => `${TAGGER_ID}-${version}-${String(part).padStart(3, '0')}.json`
/** `imports/` 里属于本模型的包文件名：只认 `pnpm tag` 生成的那种形状。本模型的 id 只有这些文件能用（见 lib/import-core.ts 与 tag.ts 的 `checkPackages`） */
export const isOwnPackage = (name: string) => name.startsWith(`${TAGGER_ID}-`) && /^-r\d+-[0-9a-f]{12}-\d{3}\.json$/.test(name.slice(TAGGER_ID.length))

/**
 * 这个仓现在应该有的包：文件名 → 字节。`only` 不给就打仓里全部有名片的作品。
 * 一个文件最多 `config.import.max_items_per_package` 篇，按作品键排序后切；`untagged` 记在第一个文件里。
 */
export async function expectedPackages(root: string, only?: ReadonlySet<string>): Promise<{ run: TagRun; files: Map<string, string> }> {
  const config = loadConfig(root)
  const run = await tagWorks(loadWorks(root), loadVocab(root).tags, { minConfidence: config.model_min_confidence, maxTags: config.import?.max_tags_per_work ?? 20, ...(only ? { only } : {}) })
  const perFile = Math.max(1, config.import?.max_items_per_package ?? 5000)
  const files = new Map<string, string>()
  const parts = Math.max(1, Math.ceil(run.items.length / perFile))
  if (run.items.length + run.untagged.length > 0) {
    for (let part = 1; part <= parts; part++) {
      files.set(packageName(run.tagger.version, part), serializePackage({
        ...buildTagContribution(run.tagger, []), untagged: part === 1 ? run.untagged : [], items: run.items.slice((part - 1) * perFile, part * perFile),
      }))
    }
  }
  return { run, files }
}
