/**
 * 结构闸第二道：仓里的数据文件（data/、vocab/、config/、imports/）——过大的文件、邮箱、JSONL 坏行，账本、登录名快照、
 * 标准答案、模型参考标注、名片各自的行成不成形。规则登记在两张表里：全仓规则（一趟只跑一次）与按文件的规则（每个文件按登记顺序跑）。
 * 加一条规则就是登记一行。这里不管只追加（check-append-only.ts）与导出读回（check-export.ts）；词表的判法在 check-vocab.ts，这里只登记。
 */
import { readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { EVIDENCE_STUDY_DESIGNS, EVIDENCE_TRUST_TIERS, normalizeTag } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { MODEL_ANNOTATOR, MODEL_ID, REPO_ROOT, findEmail, isWorkKey, listFiles, loadVocab, loadWorks, maskEmail, paths, readJsonl } from './store.js'
import type { GoldRow, JsonlBad, JsonlLine, ReferenceRow, Vocab, WorkSnapshot } from './store.js'
import { loadCandidates } from './candidates.js'
import { checkConcepts, checkFacets, checkTagVocabulary } from './check-vocab.js'
import { named } from './check-rules.js'
import type { Problem } from './check-rules.js'

export const MAX_FILE_BYTES = 50 * 1024 * 1024
const BY_ID = /^(gh:\d+|redacted:[0-9a-f]{12})$/
/** 断言文件只能叫 `data/assertions/<yyyy>/<mm>.jsonl` 或 `<mm>-NNN.jsonl`（别的名字读得到却容易躲过检查） */
const ASSERTION_FILE = /^data\/assertions\/\d{4}\/(0[1-9]|1[0-2])(-\d{3})?\.jsonl$/

export function checkAnnotation(a: EvidenceAnnotation, where: string): Problem[] {
  const out: Problem[] = []
  if (!a.by || typeof a.by.id !== 'string') { out.push({ where, what: 'assertion without by.id' }); return out }
  if (a.by.kind === 'model') { if (!MODEL_ID.test(a.by.id) || a.by.tier !== 'model' || !a.by.model_version) out.push({ where, what: `model actor needs a model id, tier model and model_version: ${a.by.id}` }) }
  else if (!BY_ID.test(a.by.id)) out.push({ where, what: `by.id must look like gh:<digits> or redacted:<12 hex>: ${a.by.id}` })
  if (!(EVIDENCE_TRUST_TIERS as readonly string[]).includes(a.by.tier)) out.push({ where, what: `unknown tier ${String(a.by.tier)}` })
  if (typeof a.id !== 'string' || !/^a_[0-9a-f]{20}$/.test(a.id)) out.push({ where, what: `bad assertion id ${String(a.id)}` })
  if (!isWorkKey(a.work_id)) out.push({ where, what: `bad work_id ${String(a.work_id)}` })
  return out
}

/** 标准答案的一行 */
export function checkGoldRow(g: GoldRow, where: string): Problem[] {
  const out: Problem[] = []
  if (!g || !isWorkKey(g.work_id)) { out.push({ where, what: `bad gold work_id ${String(g?.work_id)}` }); return out }
  if (!Array.isArray(g.tags) || g.tags.some((t) => typeof t !== 'string' || normalizeTag(t) === null)) out.push({ where, what: 'gold tags must be an array of valid tags (an empty array means: none of them)' })
  if (g.design !== undefined && g.design !== null && !(EVIDENCE_STUDY_DESIGNS as readonly string[]).includes(g.design)) out.push({ where, what: `gold design not in the engine vocabulary: ${String(g.design)}` })
  if (typeof g.by !== 'string' || !BY_ID.test(g.by)) out.push({ where, what: `gold by must look like gh:<digits>: ${String(g.by)}` })
  if (typeof g.at !== 'string' || Number.isNaN(Date.parse(g.at))) out.push({ where, what: 'gold at must be an ISO time' })
  return out
}

/**
 * 模型参考标注（`data/model-reference/*.jsonl`）的一行。标注者必须是 `model:<id>`——人的账号不许出现在这里，
 * 模型也不许出现在标准答案里，两边互不混入。标签必须在受控词表里（`vocabulary` 是词表的标签键）。
 */
export function checkReferenceRow(r: ReferenceRow, where: string, vocabulary?: ReadonlySet<string>): Problem[] {
  const out: Problem[] = []
  if (!r || !isWorkKey(r.work_id)) { out.push({ where, what: `bad model-reference work_id ${String(r?.work_id)}` }); return out }
  if (!Array.isArray(r.tags) || r.tags.some((t) => typeof t !== 'string' || normalizeTag(t) === null)) out.push({ where, what: 'model-reference tags must be an array of valid tags' })
  else if (vocabulary) for (const t of r.tags) if (!vocabulary.has(normalizeTag(t)!)) out.push({ where, what: `model-reference tag is not in vocab/tags.json: ${t}` })
  if (typeof r.by !== 'string' || !MODEL_ANNOTATOR.test(r.by)) out.push({ where, what: `model-reference by must look like model:<id> (human labels belong in data/gold): ${String(r.by)}` })
  if (typeof r.at !== 'string' || Number.isNaN(Date.parse(r.at))) out.push({ where, what: 'model-reference at must be an ISO time' })
  if ('design' in (r as object)) out.push({ where, what: 'model-reference rows carry tags only (no design)' })
  return out
}

/** JSON 文件解析后再写出来的样子：原文里用转义（`\u0040`）写的字符在这里是它本来的字。不是合法 JSON ⇒ 空串（别的检查会报） */
function decodedJson(content: string): string {
  try { return JSON.stringify(JSON.parse(content)) ?? '' } catch { return '' }
}

// ── 规则表 ──────────────────────────────────────────────────────────────────────

/** 这一趟检查共用的东西：仓根、各目录、词表、受控标签的键，还有跨文件要记的（见过的断言编号 → 第一次出现的位置） */
export interface RepoRun {
  root: string
  paths: ReturnType<typeof paths>
  vocab: Vocab
  tagKeys: ReadonlySet<string>
  seenIds: Map<string, string>
}

/** 正在查的一个文件。内容只读一次；`jsonl()` 第一次用到才解析，同一个文件只解析一次 */
export interface CheckedFile {
  path: string
  /** 相对仓根的路径（问题里的位置用它） */
  rel: string
  size: number
  content: string
  jsonl(): { rows: JsonlLine[]; bad: JsonlBad[] }
}

/** 全仓规则：一趟只跑一次 */
export interface RepoRule { id: string; check(run: RepoRun): Problem[] }
/** 按文件的规则：`applies` 说管不管这个文件，管就查一次 */
export interface FileRule { id: string; applies(file: CheckedFile, run: RepoRun): boolean; check(file: CheckedFile, run: RepoRun): Problem[] }
/** 逐行的规则组：这个文件的每一行依次走完组里的每条规则，再走下一行（`where` 是「文件:行号」） */
export interface RowRules {
  applies(file: CheckedFile, run: RepoRun): boolean
  rows: Array<{ id: string; check(row: JsonlLine, where: string, run: RepoRun): Problem[] }>
}
export interface DataRules { repo: readonly RepoRule[]; files: ReadonlyArray<FileRule | RowRules> }

const isJsonl = (file: CheckedFile): boolean => file.path.endsWith('.jsonl')
const under = (file: CheckedFile, dir: string): boolean => isJsonl(file) && file.path.startsWith(dir)

/** 同一个断言编号只能出现一次：原样再追加一遍的行过得了只追加闸，读的时候却会被当成两条 */
function duplicateAssertionId(row: JsonlLine, where: string, run: RepoRun): Problem[] {
  const id = (row.value as { id?: unknown } | null)?.id
  if (typeof id !== 'string') return []
  const first = run.seenIds.get(id)
  if (first) return [{ where, what: `duplicate assertion id ${id} (first seen at ${first})` }]
  run.seenIds.set(id, where)
  return []
}

/** 登录名快照：账号只能是 gh:<数字 id>（抹名时整行删掉，所以这里不该有代号），登录名是字符串 */
function checkActorRow(row: JsonlLine, where: string): Problem[] {
  const a = row.value as { id?: unknown; login?: unknown } | null
  if (typeof a?.id !== 'string' || !/^gh:\d+$/.test(a.id)) return [{ where, what: `actor id must look like gh:<digits>: ${String(a?.id)}` }]
  if (typeof a.login !== 'string' || a.login === '') return [{ where, what: 'actor row needs a login' }]
  return []
}

/** 名片的一行：不存摘要；作品键是归一后的写法 */
function checkWorkRow(row: JsonlLine, where: string): Problem[] {
  const out: Problem[] = []
  const w = row.value as WorkSnapshot
  if (w.card && w.card.abstract !== null) out.push({ where, what: 'card.abstract must be null' })
  if (typeof w.work_id !== 'string') out.push({ where, what: 'work snapshot without work_id' })
  else if (!isWorkKey(w.work_id)) out.push({ where, what: `bad work_id ${w.work_id}` })
  return out
}

/** 全仓规则，按登记顺序跑。候选数字（data/model-candidates/）：形状、范围、作品存在、同一文件里同一篇只出现一次 */
const REPO_RULES: RepoRule[] = [
  { id: 'vocab.facets', check: (run) => checkFacets(run.vocab.facets) },
  { id: 'vocab.concepts', check: (run) => checkConcepts(run.vocab.concepts) },
  { id: 'vocab.tags', check: (run) => checkTagVocabulary(run.vocab.tags) },
  {
    id: 'candidates',
    check: (run) => loadCandidates(run.root, new Set(loadWorks(run.root).keys())).problems
      .map((x) => ({ where: `${x.file}${x.where ? ` ${x.where}` : ''}`, what: `candidate: ${x.code}` })),
  },
]

/** 按文件的规则：外层按文件、内层按这里的登记顺序（问题清单的先后由它定，挪一行就是改清单） */
const FILE_RULES: Array<FileRule | RowRules> = [
  {
    id: 'file.size',
    applies: () => true,
    check: (file) => (file.size >= MAX_FILE_BYTES ? [{ where: file.rel, what: `file is ${(file.size / 1024 / 1024).toFixed(1)} MB (limit 50 MB)` }] : []),
  },
  {
    id: 'file.email',
    applies: () => true,
    check: (file) => {
      const email = findEmail(file.content) ?? (file.path.endsWith('.json') ? findEmail(decodedJson(file.content)) : null)
      return email ? [{ where: file.rel, what: `looks like an email address: ${maskEmail(email)}` }] : []
    },
  },
  {
    id: 'ledger.file-name',
    applies: (file, run) => under(file, run.paths.assertions) && !ASSERTION_FILE.test(file.rel.split('\\').join('/')),
    check: (file) => [{ where: file.rel, what: 'unexpected file under data/assertions (expected <yyyy>/<mm>.jsonl or <yyyy>/<mm>-NNN.jsonl)' }],
  },
  {
    id: 'jsonl.parse',
    applies: isJsonl,
    check: (file) => file.jsonl().bad.map((b) => ({ where: `${file.rel}:${b.line}`, what: `unparsable JSONL line (${b.error})` })),
  },
  {
    applies: (file, run) => under(file, run.paths.assertions),
    rows: [
      { id: 'ledger.assertion', check: (row, where) => checkAnnotation(row.value as EvidenceAnnotation, where) },
      { id: 'ledger.duplicate-id', check: duplicateAssertionId },
    ],
  },
  { applies: (file, run) => isJsonl(file) && file.path === run.paths.actors, rows: [{ id: 'actors.row', check: checkActorRow }] },
  {
    applies: (file, run) => under(file, join(run.root, 'data', 'gold')),
    rows: [{ id: 'gold.row', check: (row, where) => checkGoldRow(row.value as GoldRow, where) }],
  },
  {
    applies: (file, run) => under(file, join(run.root, 'data', 'model-reference')),
    rows: [{ id: 'model-reference.row', check: (row, where, run) => checkReferenceRow(row.value as ReferenceRow, where, run.tagKeys) }],
  },
  { applies: (file, run) => under(file, run.paths.works), rows: [{ id: 'works.row', check: checkWorkRow }] },
]

/** 结构闸登记在册的数据规则。测试可以在它后面接一行再交给 `checkRepo` */
export const DATA_RULES: DataRules = { repo: REPO_RULES, files: FILE_RULES }

/** 读进一个文件：先看大小、再读内容（各一次）；JSONL 等到有规则要才解析 */
function openFile(path: string, root: string): CheckedFile {
  const size = statSync(path).size
  const content = readFileSync(path, 'utf8')
  let parsed: { rows: JsonlLine[]; bad: JsonlBad[] } | null = null
  return { path, rel: relative(root, path), size, content, jsonl: () => (parsed ??= readJsonl(path)) }
}

/** 一个文件走完按文件的规则表 */
function checkFile(file: CheckedFile, run: RepoRun, rules: DataRules['files']): Problem[] {
  const out: Problem[] = []
  for (const rule of rules) {
    if (!rule.applies(file, run)) continue
    if (!('rows' in rule)) { out.push(...named(rule.id, rule.check(file, run))); continue }
    for (const row of file.jsonl().rows) {
      const where = `${file.rel}:${row.line}`
      for (const r of rule.rows) out.push(...named(r.id, r.check(row, where, run)))
    }
  }
  return out
}

/** 全仓检查（data / vocab / config / imports）：先全仓规则，再逐个文件走按文件的规则 */
export function checkRepo(root: string = REPO_ROOT, rules: DataRules = DATA_RULES): Problem[] {
  const out: Problem[] = []
  const vocab = loadVocab(root)
  const run: RepoRun = { root, paths: paths(root), vocab, tagKeys: new Set(Object.keys(vocab.tags.tags)), seenIds: new Map() }
  for (const rule of rules.repo) out.push(...named(rule.id, rule.check(run)))
  const dataFiles = [...listFiles(join(root, 'data')), ...listFiles(join(root, 'vocab')), ...listFiles(join(root, 'config')), ...listFiles(join(root, 'imports'))]
  for (const f of dataFiles) out.push(...checkFile(openFile(f, root), run, rules.files))
  return out
}
