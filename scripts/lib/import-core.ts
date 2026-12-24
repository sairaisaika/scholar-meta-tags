/**
 * 贡献包入库的规则（零 IO）：重放账本得出每个模型当前的回答、逐包验形、生成要写的断言，以及记在 note 里那一串的拼法与读法。
 * 这个文件只管「给我一组名字加内容，告诉你哪些包收、要写哪些行」；包从哪里读、写到哪个文件、补名片、打印，都在 `scripts/import.ts`，不在这里。
 * ─────────────────────────────────────────────────────────────────────────────
 * **这里的格式都已经写进只追加的账本**：断言 id 里并进去的「模型@版本#次数」、回答指纹、note 的拼法、整包拒绝的判定先后、
 * 跨包连着数的时刻——改任何一处，都会让同一个包再入库时写出不一样的行。
 * 几张可变的表（当前回答、写过几次、用过的 id、谁回答过哪一篇）装在一个 `ImportState` 里整个传，不复制：
 * `replayLedger` 建它，`checkSources` 往里记「谁回答过哪一篇」，`planAssertions` 往里记这次写了什么。
 * 接一种新的包来源：在命令那边把它读成 `PackageSource`（报告里叫什么、包名、怎么取内容）交进来，这里不用改。
 */
import { normalizeTag, validateTagContribution } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { MODEL_ID, annotationId, canonical, findEmail, isWorkKey, maskEmail, sha256 } from './store.js'
import type { SmtConfig } from './store.js'
import { TAGGER_ID, isOwnPackage } from './tagger.js'

// ── note：拼与读（只在这里定义）──────────────────────────────────────────────────

/** 贡献包写成的断言的来源标记（`source.form`） */
export const IMPORT_FORM = 'import/1'

/** 贡献包入库时把置信度记在 note 里（`import:<文件>;confidence=<x>`）；没有 ⇒ null */
export const confidenceOfNote = (note: string | null | undefined): number | null => {
  const m = /(?:^|;)confidence=([0-9]*\.?[0-9]+)(?:;|$)/.exec(note ?? '')
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null
}

/** 贡献包入库时记在 note 里的「回答指纹」（`…;answer=<12 位十六进制>`）：同一个包条目写出来的各行带同一个指纹 */
export const answerOfNote = (note: string | null | undefined): string | null => /(?:^|;)answer=([0-9a-f]{12})(?:;|$)/.exec(note ?? '')?.[1] ?? null

/** 回答指纹：一条包条目收下的全部（标签键, 置信度），按标签键排好后取摘要的前 12 位。只看回答，不看版本、不看先后 */
export const answerFingerprint = (suggestions: ReadonlyArray<{ tag_key: string; confidence: number | null }>): string =>
  sha256(canonical(suggestions.map((s) => [s.tag_key, s.confidence]).sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)))).slice(0, 12)

/** 贡献包断言的 note：`import:<包名>[;confidence=<x>];answer=<回答指纹>`（没有置信度就没有中间那一段）。读它用上面两个函数 */
export const importNote = (name: string, confidence: number | null, answer: string): string =>
  `import:${name}${confidence === null ? '' : `;confidence=${confidence}`};answer=${answer}`

// ── 包、报告、状态 ──────────────────────────────────────────────────────────────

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

/** 一个待验的包：从哪来都行，交进来的是名字与内容 */
export interface PackageSource {
  /** 报告与日志里怎么称呼它（`imports/` 里的包是 `imports/<相对路径>`） */
  file: string
  /** 相对于包所在那一层的路径（用 `/` 分隔）。只有就在那一层的才收，它也就是包名（写进 note） */
  rel: string
  /** 取内容。名字不合规矩的包不会去取 */
  read: () => string
}

/** 配置里入库用得着的三个数 */
export interface ImportRules { minConfidence: number; maxItems: number; maxTags: number }
export const importRulesOf = (config: SmtConfig): ImportRules =>
  ({ minConfidence: config.model_min_confidence, maxItems: config.import?.max_items_per_package ?? 5000, maxTags: config.import?.max_tags_per_work ?? 20 })

/** 验过形的包：留着它的报告，后面生成断言时接着往里记数 */
export interface CheckedPackage { name: string; report: PackageReport; tagger: { id: string; version: string }; items: ReturnType<typeof validateTagContribution>['items'] }

/** 入库一趟的可变状态：整个传，不复制 */
export interface ImportState {
  /** （模型, 作品）的键：作品键先按名片的别名换成同一个 */
  group: (model: string, work: string) => string
  /** 账本里每个（模型, 作品）当前生效的那一组回答：最后写进来的贡献包断言的（版本, 回答指纹） */
  current: Map<string, { version: string; answer: string | null }>
  /** 同一个（模型, 版本, 作品, 标签键）写过几次：并进断言 id，同一组被重新写一遍时 id 不重 */
  written: Map<string, number>
  /** 账本里已有的、加上这一趟生成的断言 id */
  existing: Set<string>
  /** 仓里已有、但不是贡献包写进来的模型 id */
  reserved: Set<string>
  /** 这一趟里谁已经回答过哪一篇：（模型, 作品）→ 那个包在报告里的名字 */
  answered: Map<string, string>
  /** 账本里最晚的时刻（毫秒；空账本是 0） */
  lastAt: number
}

const slot = (model: string, version: string, work: string, subject: string) => `${model}\u0000${version}\u0000${work}\u0000${subject}`

/** 重放账本（`loadAssertions` 已按时间排好序）：得出每个（模型, 作品）当前生效的回答、各个位置写过几次、最晚的时刻 */
export function replayLedger(ledger: readonly EvidenceAnnotation[], canon: (workId: string) => string): ImportState {
  const existing = new Set(ledger.map((a) => a.id))
  // 作品键先按名片的别名换成同一个：同一篇用 doi 与 openalex 两种键出现，算同一篇
  const group = (model: string, work: string) => `${model}\u0000${canon(work)}`
  const current = new Map<string, { version: string; answer: string | null }>()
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
  return { group, current, written, existing, reserved, answered: new Map<string, string>(), lastAt }
}

// ── 逐包验形 ────────────────────────────────────────────────────────────────────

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

/**
 * 逐包验形。`imports/` 里的包就是每个模型当前的回答，所以同一个模型不许有两个包回答同一篇（后一个整包拒绝）。
 * 每个来源都出一份报告（按交进来的先后）；通过的另外放进 `good`，交给 `planAssertions`。
 */
export function checkSources(state: ImportState, sources: readonly PackageSource[], rules: ImportRules): { reports: PackageReport[]; good: CheckedPackage[] } {
  const reports: PackageReport[] = []
  const good: CheckedPackage[] = []
  for (const source of sources) {
    const report: PackageReport = { file: source.file, refused: null, reason: null, tagger: null, works: 0, suggestions: 0, added: 0, existing: 0, issues: [], details: [], dropped: { invalid: 0, out_of_vocabulary: 0, below_threshold: 0, over_limit: 0 } }
    reports.push(report)
    const checked = checkSource(state, source, report, rules)
    if (checked) good.push(checked)
  }
  return { reports, good }
}

/** 一个包整体成不成形：文件名、邮箱、JSON、模型 id 与版本。被拒 ⇒ 在报告里记下代码与原因，回 null；判定的先后就是下面的先后 */
function checkSource(state: ImportState, source: PackageSource, report: PackageReport, rules: ImportRules): CheckedPackage | null {
  const { rel } = source
  const name = rel.slice(rel.lastIndexOf('/') + 1)
  const { maxItems, maxTags } = rules
  const refuse = (code: NonNullable<PackageReport['refused']>, reason: string): null => { report.refused = code; report.reason = reason; return null }
  // 包只放在 imports/ 这一层：子目录里的同名文件会让「按文件名认包」的检查看走眼
  if (rel !== name) return refuse('bad_file_name', '贡献包只能放在 imports/ 这一层，不能放在子目录里')
  if (!name.endsWith('.json')) return refuse('bad_file_name', '贡献包的文件名要以小写的 .json 结尾；这个文件没有被读')
  if (!FILE_NAME.test(name)) return refuse('bad_file_name', '文件名只能用字母、数字、. _ -（以字母或数字开头，连扩展名最长 86 个字符）')
  const text = source.read()
  // 邮箱在这里就拦：等写进只追加的账本再由结构闸报出来，就撤不干净了
  const email = findEmail(text)
  if (email) return refuse('contains_email', `包里有像邮箱的内容（${maskEmail(email)}）；这个仓不存邮箱`)
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return refuse('not_json', '不是合法的 JSON') }
  // 解析之后再扫一遍：原文里把 @ 写成转义（\u0040）的，上面那一遍看不见，写进账本的却是解析出来的字
  const hidden = findEmail(JSON.stringify(raw) ?? '')
  if (hidden) return refuse('contains_email', `包里有像邮箱的内容（${maskEmail(hidden)}，原文里用转义写的）；这个仓不存邮箱`)
  // 词表开放（null）：平台不限定标签，归一与别名在裁决与页面那一层处理
  const v = validateTagContribution(raw, { vocabulary: null, minConfidence: rules.minConfidence, maxItems, maxTags })
  report.issues = v.issues.map((i) => ({ code: i.code, index: i.index }))
  report.dropped = v.dropped
  if (!v.tagger) { const code = v.issues[0]?.code === 'bad_tagger' ? 'bad_tagger' : 'not_an_object'; return refuse(code, refusalReason(code, raw)) }
  if (!MODEL_ID.test(v.tagger.id)) return refuse('bad_model_id', 'tagger.id 只能用小写字母、数字、. _ -（以字母或数字开头，最长 64 个字符）')
  if (state.reserved.has(v.tagger.id)) return refuse('reserved_model_id', `模型 id ${v.tagger.id} 已经被仓里不是贡献包写进来的记录用着，换一个`)
  // 本仓打标签器的 id 只给它自己生成的文件用（那些文件要过可复现检查）；别的文件用这个 id 就是冒用
  if (v.tagger.id === TAGGER_ID && !isOwnPackage(name)) return refuse('reserved_model_id', `模型 id ${TAGGER_ID} 只给本仓打标签器自己生成的文件用，换一个`)
  // 引擎只要求版本非空且不超过 64 个字符；这里再拒掉控制字符（会原样进日志与账本）
  if (/[\u0000-\u001f\u007f]/.test(v.tagger.version)) return refuse('bad_tagger', 'tagger.version 里有控制字符')
  report.tagger = v.tagger
  return checkItems(state, { name, report, raw, v, tagger: v.tagger }, rules)
}

/** 整体成形的包：原文解析出来的东西、引擎验过的结果、认下来的模型 */
interface ParsedPackage {
  name: string
  report: PackageReport
  raw: unknown
  v: ReturnType<typeof validateTagContribution>
  tagger: { id: string; version: string }
}

/** 包里的条目：逐条说明（没收的是第几条、为什么；收下的条目里哪些标签没收）、作品键成不成形、同一个模型有没有别的包回答过同一篇 */
function checkItems(state: ImportState, pkg: ParsedPackage, rules: ImportRules): CheckedPackage | null {
  const { name, report, raw, v, tagger } = pkg
  const { maxItems, maxTags } = rules
  // 引擎收下的条目按原来的先后排着：包里没被它逐条报出来的那些下标，依次对上（这样后面的问题也说得出是第几条）
  const rawItems = (raw as { items: unknown[] }).items
  const refusedIndex = new Set(v.issues.map((i) => i.index).filter((i): i is number => i !== null))
  const keptIndex: number[] = []
  for (let i = 0; i < Math.min(rawItems.length, Math.max(1, maxItems)); i++) if (!refusedIndex.has(i)) keptIndex.push(i)
  const rawOf = (index: number) => { const o = rawItems[index]; return o && typeof o === 'object' ? (o as { work_id?: unknown; tags?: unknown }) : null }
  const where = (index: number) => `第 ${index + 1} 条（${shown(rawOf(index)?.work_id ?? '没写 work_id')}）`
  const min = Math.min(1, Math.max(0, rules.minConfidence))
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
  const clash = kept.find((x) => state.answered.has(state.group(tagger.id, x.item.work_id)))
  if (clash) {
    const other = state.answered.get(state.group(tagger.id, clash.item.work_id))!
    report.issues.push({ code: `overlaps ${other}`, index: null })
    report.refused = 'overlapping_package'
    report.reason = `${where(clash.index)}已经由同一个模型的另一个包 ${other} 回答过；同一个模型的两个包不能回答同一篇——出新包时把旧包从 imports/ 拿走`
    return null
  }
  for (const item of items) state.answered.set(state.group(tagger.id, item.work_id), report.file)
  // 收下的条目里，没收下的标签点名
  for (const { index, item } of kept) {
    const lost = tagNotes(index, new Set(item.suggestions.map((s) => s.tag_key)))
    if (lost.length > 0) notes.set(index, `${where(index)}：收下 ${item.suggestions.length} 个标签，另有 ${lost.length} 个没收：${lost.join('、')}`)
  }
  report.details = [...notes.entries()].sort((a, b) => a[0] - b[0]).map(([, text]) => text)
  report.works = items.length
  return { name, report, tagger, items }
}

// ── 生成要写的断言 ──────────────────────────────────────────────────────────────

/**
 * 与账本里当前生效的那一组比，生成要写的断言（按包的先后、包里条目的先后、条目里标签的先后）。
 * `touchedWorks` 是包里提到的全部作品（不只是这次有新断言的），补名片用。各包报告里的建议数、新增数、已有数在这里记。
 */
export function planAssertions(state: ImportState, good: readonly CheckedPackage[], now: Date): { fresh: EvidenceAnnotation[]; touchedWorks: Set<string> } {
  const fresh: EvidenceAnnotation[] = []
  const touchedWorks = new Set<string>()
  // 第二遍：与账本里当前生效的那一组比。一样 ⇒ 不写；不一样（新版本、同版本但答案变了、被别的回答盖过之后又改回来）⇒ 整组写进来
  // 时间严格递增（毫秒），并且排在账本里已有的每一条之后：这一次写的一定是「最后写进来的」
  let clock = Math.max(now.getTime(), state.lastAt + 1)
  for (const { name, report, tagger, items } of good) {
    for (const item of items) {
      // 包里提到的作品都记下来补名片（不只是这次有新断言的）：上次没问成的，这次接着补
      touchedWorks.add(item.work_id)
      report.suggestions += item.suggestions.length
      const answer = answerFingerprint(item.suggestions)
      // 只比回答，不比版本：换了版本而这一篇的回答没变，就一行不写（改一个词条不该把一万多行重写一遍）；
      // 这一篇上标的版本因此是「第一次给出现在这个回答的那个版本」
      const cur = state.current.get(state.group(tagger.id, item.work_id))
      if (cur && cur.answer === answer) { report.existing += item.suggestions.length; continue }
      state.current.set(state.group(tagger.id, item.work_id), { version: tagger.version, answer })
      for (const s of item.suggestions) {
        const base = {
          work_id: item.work_id, kind: 'tag' as const, op: 'add' as const, subject: `tag:${s.tag_key}`,
          by: { kind: 'model' as const, id: tagger.id, tier: 'model' as const, model_version: tagger.version },
          payload: { kind: 'tag' as const, tag: s.label }, source: { form: IMPORT_FORM },
        }
        // 断言 id 的算法不含版本与次数；这里并进去算：同一个标签在两个版本下、或同一组被重新写一遍，都是不同的断言
        const k = slot(tagger.id, tagger.version, item.work_id, base.subject)
        const n = state.written.get(k) ?? 0
        let id = annotationId({ ...base, by: { ...base.by, id: `${tagger.id}@${tagger.version}#${n}` } })
        for (let bump = n + 1; state.existing.has(id); bump++) id = annotationId({ ...base, by: { ...base.by, id: `${tagger.id}@${tagger.version}#${bump}` } })
        state.written.set(k, n + 1)
        state.existing.add(id)
        report.added++
        fresh.push({ id, at: new Date(clock++).toISOString(), ...base, note: importNote(name, s.confidence, answer), supersedes: null })
      }
    }
  }
  return { fresh, touchedWorks }
}
