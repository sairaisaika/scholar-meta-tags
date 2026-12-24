/**
 * 批量入口：把 `imports/*.json` 里的贡献包（引擎的 `EvidenceTagContribution`：一个模型给一批论文打的标签）写成模型层断言。
 * ─────────────────────────────────────────────────────────────────────────────
 * 校验全部交给引擎 `validateTagContribution`（与单篇建议同一套清洗：归一、置信门槛、去重、上限）；这里只管「文件在哪、写到哪」。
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
import { basename, join, relative } from 'node:path'
import { normalizeTag, parseWorkRef, validateTagContribution } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { createOpenAlex } from './lib/openalex.js'
import type { OpenAlex } from './lib/openalex.js'
import { REPO_ROOT, annotationId, appendAssertions, appendWork, canonical, findEmail, findWork, isWorkKey, listFiles, loadAssertions, loadConfig, loadWorks, maskEmail, sha256 } from './lib/store.js'
import type { WorkSnapshot } from './lib/store.js'
import { IMPORT_FORM, answerOfNote, workCanon } from './lib/export-core.js'
import { TAGGER_ID, isOwnPackage } from './tag.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

/** 模型 id 的形状（与结构闸对模型断言的要求一致） */
export const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/
/** 贡献包的文件名（会写进断言的 note，所以不许有 `@`、空格之类） */
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.json$/

export interface PackageReport {
  file: string
  /** 整包被拒的原因；通过为 null */
  refused: 'bad_file_name' | 'contains_email' | 'not_json' | 'not_an_object' | 'bad_tagger' | 'bad_model_id' | 'reserved_model_id' | 'overlapping_package' | null
  /** 整包被拒时的一句原因（给人读的；代码在 `refused`） */
  reason: string | null
  tagger: { id: string; version: string } | null
  works: number
  suggestions: number
  /** 新写（或 dry-run 时将要写）的断言数 */
  added: number
  /** 已经是账本里当前生效的那一组、不用再写的建议数 */
  existing: number
  /** 逐条问题（坏作品键、重复作品、没有合法标签、条目超上限）；`index` 是条目在包的 `items` 里的下标（从 0 数），整包的问题为 null */
  issues: Array<{ code: string; index: number | null }>
  /** 逐条说明（给人读的，一行一条）：每个没收的条目是第几条、哪一篇、为什么；收下的条目里没收下的标签是哪几个、为什么 */
  details: string[]
  dropped: { invalid: number; out_of_vocabulary: number; below_threshold: number; over_limit: number }
}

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

/** 不可信的文字进日志之前：控制字符换成空格、截到 80 个字符 */
const shown = (raw: unknown): string => {
  const text = (typeof raw === 'string' ? raw : JSON.stringify(raw) ?? String(raw)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}
const ISSUE_TEXT: Record<string, string> = {
  bad_work_id: '作品键认不出来（要写成 doi:… / openalex:W… / pmid:…，DOI 链接也认）',
  duplicate_work: '与包里前面的条目是同一篇（一篇只能有一条）',
  unsupported_work_id: '这里只认 doi: / openalex: / pmid: 三种作品键',
  malformed_work_id: '作品键的值不成形：doi: 后面是 10.<4–9 位数字>/…，openalex: 后面是 W 加数字，pmid: 后面是不带前导零的数字（最多 9 位）',
}
/** 整包被拒时说哪里不对：引擎只回一个代码，这里对着原文再看一眼 */
function refusalReason(code: 'not_an_object' | 'bad_tagger', raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '包应当是一个 JSON 对象（{ "tagger": …, "items": [ … ] }）'
  const r = raw as { tagger?: unknown }
  if (code === 'not_an_object') return '缺 items，或 items 不是数组'
  const t = r.tagger && typeof r.tagger === 'object' ? (r.tagger as { id?: unknown; version?: unknown }) : null
  if (!t) return '缺 tagger（模型的 id 与 version）'
  const id = typeof t.id === 'string' ? t.id.trim() : ''
  if (!id) return '缺 tagger.id'
  if (id.length > 64) return 'tagger.id 超过 64 个字符'
  if (!/^[\w.:@/-]+$/.test(id)) return 'tagger.id 里有不允许的字符'
  const version = typeof t.version === 'string' ? t.version.trim() : ''
  if (!version) return '缺 tagger.version（必填，字符串）'
  return 'tagger.version 超过 64 个字符'
}
/**
 * 一条里哪些标签没收下、各自为什么。照引擎清洗的顺序再走一遍只为了点名（收不收仍以引擎的结果为准）：
 * 不成形 → 低于门槛 → 同一个标签留置信度最高的 → 按置信度从高到低、再按标签键排序，超出上限的去掉。
 */
function droppedTags(rawTags: readonly unknown[], kept: ReadonlySet<string>, min: number, maxTags: number): string[] {
  const out: string[] = []
  const over = new Set<string>()
  for (const raw of rawTags) {
    const s = raw && typeof raw === 'object' ? (raw as { tag?: unknown; confidence?: unknown }) : null
    const key = s ? normalizeTag(s.tag) : null
    if (!s || !key) { out.push(`${JSON.stringify(shown(s ? s.tag ?? '' : raw))}（标签不成形）`); continue }
    const c = typeof s.confidence === 'number' && Number.isFinite(s.confidence) ? Math.min(1, Math.max(0, s.confidence)) : null
    if (c !== null && c < min) { out.push(`${JSON.stringify(shown(s.tag))}（置信度 ${c} 低于门槛 ${min}）`); continue }
    if (!kept.has(key) && !over.has(key)) { over.add(key); out.push(`${JSON.stringify(shown(s.tag))}（超出每篇 ${maxTags} 个的上限）`) }
  }
  return out
}

export async function runImport(deps: ImportDeps = {}): Promise<{ packages: PackageReport[]; added: number; cards: number; files: string[] }> {
  const root = deps.root ?? REPO_ROOT
  const log = deps.log ?? ((s: string) => console.log(s))
  const now = (deps.now ?? (() => new Date()))()
  const config = loadConfig(root)
  const maxItems = config.import?.max_items_per_package ?? 5000
  const maxTags = config.import?.max_tags_per_work ?? 20
  const ledger = loadAssertions(root).assertions
  const existing = new Set(ledger.map((a) => a.id))
  // 账本里每个（模型, 作品）当前生效的那一组回答：最后写进来的贡献包断言的（版本, 回答指纹）。loadAssertions 已按时间排好序
  // 作品键先按名片的别名换成同一个：同一篇用 doi 与 openalex 两种键出现，算同一篇
  const canon = workCanon(loadWorks(root))
  const group = (model: string, work: string) => `${model}\u0000${canon(work)}`
  const current = new Map<string, { version: string; answer: string | null }>()
  // 同一个（模型, 版本, 作品, 标签键）写过几次：并进断言 id，同一组被重新写一遍时 id 不重
  const slot = (model: string, version: string, work: string, subject: string) => `${model}\u0000${version}\u0000${work}\u0000${subject}`
  const written = new Map<string, number>()
  let lastAt = 0
  for (const a of ledger) {
    const t = Date.parse(a.at)
    if (Number.isFinite(t) && t > lastAt) lastAt = t
    if (a.by.kind !== 'model' || a.kind !== 'tag' || a.op !== 'add' || a.source?.form !== IMPORT_FORM) continue
    current.set(group(a.by.id, a.work_id), { version: a.by.model_version ?? '', answer: answerOfNote(a.note) })
    const k = slot(a.by.id, a.by.model_version ?? '', a.work_id, a.subject)
    written.set(k, (written.get(k) ?? 0) + 1)
  }
  // 仓里已有、但不是贡献包写进来的模型 id（样本脚本的那些）不许被贡献包冒用——否则质量表会把两者算成一个模型
  const reserved = new Set(ledger.filter((a) => a.by.kind === 'model' && a.source?.form !== IMPORT_FORM).map((a) => a.by.id))
  const packages: PackageReport[] = []
  const fresh: EvidenceAnnotation[] = []
  const touchedWorks = new Set<string>()

  // 第一遍：逐包验形。`imports/` 里的包就是每个模型当前的回答，所以同一个模型不许有两个包回答同一篇
  type Checked = { name: string; report: PackageReport; tagger: { id: string; version: string }; items: ReturnType<typeof validateTagContribution>['items'] }
  const good: Checked[] = []
  const answered = new Map<string, string>()
  const importsDir = join(root, 'imports')
  // imports/ 里除了这一层的 README.md，每个文件都当作一个包来看：扩展名不对的也报出来，不悄悄跳过
  for (const file of listFiles(importsDir)) {
    const name = basename(file)
    const rel = relative(importsDir, file).split('\\').join('/')
    if (rel === 'README.md') continue
    const report: PackageReport = { file: `imports/${rel}`, refused: null, reason: null, tagger: null, works: 0, suggestions: 0, added: 0, existing: 0, issues: [], details: [], dropped: { invalid: 0, out_of_vocabulary: 0, below_threshold: 0, over_limit: 0 } }
    packages.push(report)
    const refuse = (code: NonNullable<PackageReport['refused']>, reason: string) => { report.refused = code; report.reason = reason }
    // 包只放在 imports/ 这一层：子目录里的同名文件会让「按文件名认包」的检查看走眼
    if (rel !== name) { refuse('bad_file_name', '贡献包只能放在 imports/ 这一层，不能放在子目录里'); continue }
    if (!name.endsWith('.json')) { refuse('bad_file_name', '贡献包的文件名要以小写的 .json 结尾；这个文件没有被读'); continue }
    if (!FILE_NAME.test(name)) { refuse('bad_file_name', '文件名只能用字母、数字、. _ -（以字母或数字开头，连扩展名最长 86 个字符）'); continue }
    const text = readFileSync(file, 'utf8')
    // 邮箱在这里就拦：等写进只追加的账本再由结构闸报出来，就撤不干净了
    const email = findEmail(text)
    if (email) { refuse('contains_email', `包里有像邮箱的内容（${maskEmail(email)}）；这个仓不存邮箱`); continue }
    let raw: unknown
    try { raw = JSON.parse(text) } catch { refuse('not_json', '不是合法的 JSON'); continue }
    // 解析之后再扫一遍：原文里把 @ 写成转义（\u0040）的，上面那一遍看不见，写进账本的却是解析出来的字
    const hidden = findEmail(JSON.stringify(raw) ?? '')
    if (hidden) { refuse('contains_email', `包里有像邮箱的内容（${maskEmail(hidden)}，原文里用转义写的）；这个仓不存邮箱`); continue }
    // 词表开放（null）：平台不限定标签，归一与别名在裁决与页面那一层处理
    const v = validateTagContribution(raw, { vocabulary: null, minConfidence: config.model_min_confidence, maxItems, maxTags })
    report.issues = v.issues.map((i) => ({ code: i.code, index: i.index }))
    report.dropped = v.dropped
    if (!v.tagger) { const code = v.issues[0]?.code === 'bad_tagger' ? 'bad_tagger' : 'not_an_object'; refuse(code, refusalReason(code, raw)); continue }
    if (!MODEL_ID.test(v.tagger.id)) { refuse('bad_model_id', 'tagger.id 只能用小写字母、数字、. _ -（以字母或数字开头，最长 64 个字符）'); continue }
    if (reserved.has(v.tagger.id)) { refuse('reserved_model_id', `模型 id ${v.tagger.id} 已经被仓里不是贡献包写进来的记录用着，换一个`); continue }
    // 本仓打标签器的 id 只给它自己生成的文件用（那些文件要过可复现检查）；别的文件用这个 id 就是冒用
    if (v.tagger.id === TAGGER_ID && !isOwnPackage(name)) { refuse('reserved_model_id', `模型 id ${TAGGER_ID} 只给本仓打标签器自己生成的文件用，换一个`); continue }
    // 引擎只要求版本非空且不超过 64 个字符；这里再拒掉控制字符（会原样进日志与账本）
    if (/[\u0000-\u001f\u007f]/.test(v.tagger.version)) { refuse('bad_tagger', 'tagger.version 里有控制字符'); continue }
    report.tagger = v.tagger
    // 引擎收下的条目按原来的先后排着：包里没被它逐条报出来的那些下标，依次对上（这样后面的问题也说得出是第几条）
    const rawItems = (raw as { items: unknown[] }).items
    const refusedIndex = new Set(v.issues.map((i) => i.index).filter((i): i is number => i !== null))
    const keptIndex: number[] = []
    for (let i = 0; i < Math.min(rawItems.length, Math.max(1, maxItems)); i++) if (!refusedIndex.has(i)) keptIndex.push(i)
    const rawOf = (index: number) => { const o = rawItems[index]; return o && typeof o === 'object' ? (o as { work_id?: unknown; tags?: unknown }) : null }
    const where = (index: number) => `第 ${index + 1} 条（${shown(rawOf(index)?.work_id ?? '没写 work_id')}）`
    const min = Math.min(1, Math.max(0, config.model_min_confidence))
    const tagNotes = (index: number, kept: ReadonlySet<string>): string[] => { const tags = rawOf(index)?.tags; return Array.isArray(tags) ? droppedTags(tags, kept, min, maxTags) : [] }
    const notes = new Map<number, string>()
    for (const i of v.issues) {
      if (i.code === 'too_many_items') { notes.set(-1, `包里有 ${rawItems.length} 条，超过每包 ${maxItems} 条的上限：第 ${maxItems + 1} 条起都没读，请拆成几个文件（too_many_items）`); continue }
      if (i.index === null) continue
      if (i.code === 'no_valid_tags') {
        const tags = rawOf(i.index)?.tags
        const why = !Array.isArray(tags) ? 'tags 不是数组' : tags.length === 0 ? 'tags 是空的' : `没有一个标签收得下：${tagNotes(i.index, new Set()).join('、')}`
        notes.set(i.index, `${where(i.index)}：没收——${why}（no_valid_tags）`)
      } else notes.set(i.index, `${where(i.index)}：没收——${ISSUE_TEXT[i.code] ?? i.code}（${i.code}）`)
    }
    // 平台只认 doi / openalex / pmid 三种作品键，而且值要成形
    const kept: Array<{ index: number; item: (typeof v.items)[number] }> = []
    v.items.forEach((item, k) => {
      const index = keptIndex[k] ?? null
      const code = isWorkKey(item.work_id) ? null : /^(doi|openalex|pmid):/.test(item.work_id) ? 'malformed_work_id' : 'unsupported_work_id'
      if (code === null) { if (index !== null) kept.push({ index, item }); return }
      report.issues.push({ code, index })
      if (index !== null) notes.set(index, `${where(index)}：没收——${ISSUE_TEXT[code]}（${code}）`)
    })
    const items = kept.map((x) => x.item)
    const clash = kept.find((x) => answered.has(group(v.tagger!.id, x.item.work_id)))
    if (clash) {
      const other = answered.get(group(v.tagger.id, clash.item.work_id))!
      report.issues.push({ code: `overlaps ${other}`, index: null })
      refuse('overlapping_package', `${where(clash.index)}已经由同一个模型的另一个包 ${other} 回答过；同一个模型的两个包不能回答同一篇——出新包时把旧包从 imports/ 拿走`)
      continue
    }
    for (const item of items) answered.set(group(v.tagger.id, item.work_id), report.file)
    // 收下的条目里，没收下的标签点名
    for (const { index, item } of kept) {
      const lost = tagNotes(index, new Set(item.suggestions.map((s) => s.tag_key)))
      if (lost.length > 0) notes.set(index, `${where(index)}：收下 ${item.suggestions.length} 个标签，另有 ${lost.length} 个没收：${lost.join('、')}`)
    }
    report.details = [...notes.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text)
    report.works = items.length
    good.push({ name, report, tagger: v.tagger, items })
  }

  // 第二遍：与账本里当前生效的那一组比。一样 ⇒ 不写；不一样（新版本、同版本但答案变了、被别的回答盖过之后又改回来）⇒ 整组写进来
  // 时间严格递增（毫秒），并且排在账本里已有的每一条之后：这一次写的一定是「最后写进来的」
  let clock = Math.max(now.getTime(), lastAt + 1)
  for (const { name, report, tagger, items } of good) {
    for (const item of items) {
      // 包里提到的作品都记下来补名片（不只是这次有新断言的）：上次没问成的，这次接着补
      touchedWorks.add(item.work_id)
      report.suggestions += item.suggestions.length
      const answer = sha256(canonical(item.suggestions.map((s) => [s.tag_key, s.confidence]).sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)))).slice(0, 12)
      // 只比回答，不比版本：换了版本而这一篇的回答没变，就一行不写（改一个词条不该把一万多行重写一遍）；
      // 这一篇上标的版本因此是「第一次给出现在这个回答的那个版本」
      const cur = current.get(group(tagger.id, item.work_id))
      if (cur && cur.answer === answer) { report.existing += item.suggestions.length; continue }
      current.set(group(tagger.id, item.work_id), { version: tagger.version, answer })
      for (const s of item.suggestions) {
        const base = {
          work_id: item.work_id, kind: 'tag' as const, op: 'add' as const, subject: `tag:${s.tag_key}`,
          by: { kind: 'model' as const, id: tagger.id, tier: 'model' as const, model_version: tagger.version },
          payload: { kind: 'tag' as const, tag: s.label }, source: { form: IMPORT_FORM },
        }
        // 断言 id 的算法不含版本与次数；这里并进去算：同一个标签在两个版本下、或同一组被重新写一遍，都是不同的断言
        const k = slot(tagger.id, tagger.version, item.work_id, base.subject)
        const n = written.get(k) ?? 0
        let id = annotationId({ ...base, by: { ...base.by, id: `${tagger.id}@${tagger.version}#${n}` } })
        for (let bump = n + 1; existing.has(id); bump++) id = annotationId({ ...base, by: { ...base.by, id: `${tagger.id}@${tagger.version}#${bump}` } })
        written.set(k, n + 1)
        existing.add(id)
        report.added++
        fresh.push({ id, at: new Date(clock++).toISOString(), ...base, note: `import:${name}${s.confidence === null ? '' : `;confidence=${s.confidence}`};answer=${answer}`, supersedes: null })
      }
    }
  }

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
        const aliases = c ? [c.id, c.doi ? `doi:${c.doi}` : null, c.pmid ? `pmid:${c.pmid}` : null].filter((k): k is string => !!k && k !== workId) : []
        const snapshot: WorkSnapshot = { work_id: workId, aliases: [...new Set(aliases)].sort(), card: c, snapshot_at: now.toISOString(), snapshot_source: 'openalex' }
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
