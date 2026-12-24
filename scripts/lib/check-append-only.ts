/**
 * 结构闸第三道：只追加——基准提交里的每个断言文件，现在的内容必须以它为字节前缀；唯一的例外是登记在册的抹名。
 * 这里要读 git 对象（可注入）；不管每一行成不成形（那是数据文件那道闸），也不管导出。整道闸算一条规则，编号 `append-only`。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listFiles } from './store.js'
import { named } from './check-rules.js'
import type { Problem } from './check-rules.js'

/** 读 git 对象（测试可注入）；失败回 null */
export interface GitRead { (args: string[]): Buffer | null }
export const realGitRead = (cwd: string): GitRead => (args) => {
  try { return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 * 1024 }) } catch { return null }
}

const REDACTED = /^redacted:[0-9a-f]{12}$/
/** 新行是不是旧行的抹名：只有 by.id 从 gh:<数字> 换成 redacted:<12 hex>，其余逐字相同。是则回（旧 id, 新 id） */
export function redactionOf(before: string, after: string): { from: string; to: string } | null {
  try {
    const a = JSON.parse(before) as { by?: { id?: unknown } }
    const b = JSON.parse(after) as { by?: { id?: unknown } }
    if (typeof a.by?.id !== 'string' || typeof b.by?.id !== 'string' || !/^gh:\d+$/.test(a.by.id) || !REDACTED.test(b.by.id)) return null
    const blank = (x: { by?: { id?: unknown } }) => JSON.stringify({ ...x, by: { ...x.by, id: '' } })
    return blank(a) === blank(b) ? { from: a.by.id, to: b.by.id } : null
  } catch { return null }
}
export const isRedactionOf = (before: string, after: string): boolean => redactionOf(before, after) !== null

const byIdOf = (line: string): string | null => {
  try { const id = (JSON.parse(line) as { by?: { id?: unknown } }).by?.id; return typeof id === 'string' ? id : null } catch { return null }
}
/** 按换行切；只去掉文件末尾换行造成的那个空元素（中间的空行算内容，插空行也是改写） */
const linesOf = (bytes: Buffer): string[] => { const out = bytes.toString('utf8').split('\n'); if (out[out.length - 1] === '') out.pop(); return out }

/**
 * 只追加闸：`base` 提交里的每个断言文件，现在必须以它为字节前缀。
 * 抹名例外要整体自洽，否则会改变裁决：一个账号只能换成一个新 id，一个新 id 只对应一个账号、且此前没出现过，
 * 这个账号在全部断言文件里的行都得换掉（不能只换一部分把一个人拆成两个，也不能把两个人并成一个）。
 * `compared: false` 表示没有基准可比（不是通过）；基准给了却解析不了 ⇒ 记一条问题。
 */
export function checkAppendOnly(root: string, base: string, git: GitRead = realGitRead(root)): { compared: boolean; files: number; problems: Problem[] } {
  const ref = base.trim()
  if (!ref || /^0+$/.test(ref)) return { compared: false, files: 0, problems: [] }
  if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) === null) {
    return { compared: false, files: 0, problems: named('append-only', [{ where: ref, what: 'append-only base commit is not in this history (was the branch force-pushed?)' }]) }
  }
  // -z：文件名原样、以 NUL 分隔（不加的话非 ASCII 名字会被加引号转义，对不上路径）
  const listed = git(['ls-tree', '-r', '-z', '--name-only', ref, '--', 'data/assertions'])
  const files = (listed?.toString('utf8') ?? '').split('\0').filter((l) => l.endsWith('.jsonl'))
  const baseRed = git(['show', `${ref}:data/REDACTIONS.md`])
  const curRedFile = join(root, 'data', 'REDACTIONS.md')
  const curRed = existsSync(curRedFile) ? readFileSync(curRedFile) : Buffer.alloc(0)
  // 声明 ＝ 抹名记录多了至少一行非空内容（只加空白不算）
  const added = baseRed !== null && curRed.length >= baseRed.length && curRed.subarray(0, baseRed.length).equals(baseRed) ? curRed.subarray(baseRed.length).toString('utf8') : baseRed === null ? curRed.toString('utf8') : ''
  const redactionDeclared = added.trim() !== ''
  // 记录的每一行写着「N 条断言」：新加的各行加起来，是这次声明换掉的行数的上限
  const addedLines = added.split('\n').filter((l) => l.trim() !== '')
  const counts = addedLines.map((l) => /[：:]\s*(\d+)\s*条/.exec(l)?.[1] ?? null)
  const declaredLines = counts.reduce((n, c) => n + (c === null ? 0 : Number(c)), 0)
  let redactedLines = 0
  const problems: Problem[] = []
  const mapping = new Map<string, string>()   // gh id → redacted id
  const reverse = new Map<string, string>()   // redacted id → gh id
  const baseIds = new Set<string>()
  for (const path of files) {
    const before = git(['show', `${ref}:${path}`])
    if (before === null) { problems.push({ where: path, what: 'could not read the base version' }); continue }
    const a = linesOf(before)
    for (const line of a) { const id = byIdOf(line); if (id) baseIds.add(id) }
    const file = join(root, path)
    if (!existsSync(file)) { problems.push({ where: path, what: 'assertion file was deleted (the ledger is append-only)' }); continue }
    const now = readFileSync(file)
    if (now.length >= before.length && now.subarray(0, before.length).equals(before)) continue
    const b = linesOf(now)
    if (b.length < a.length) { problems.push({ where: path, what: `lines were removed (${a.length} → ${b.length}); the ledger is append-only` }); continue }
    // 每个文件最多报 5 行，但整份都走完：换成代号的行要数全，才能与记录对账
    let reported = 0
    const report = (line: number, what: string) => { if (reported++ < 5) problems.push({ where: `${path}:${line}`, what }) }
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue
      const r = redactionDeclared ? redactionOf(a[i]!, b[i]!) : null
      if (!r) {
        report(i + 1, redactionDeclared ? 'line changed beyond a redaction of by.id' : 'existing line was changed (only a redaction recorded in data/REDACTIONS.md may do that)')
        continue
      }
      redactedLines++
      const to = mapping.get(r.from)
      const from = reverse.get(r.to)
      if ((to !== undefined && to !== r.to) || (from !== undefined && from !== r.from)) {
        report(i + 1, 'inconsistent redaction: one account must map to exactly one redacted id, and one redacted id to one account')
        continue
      }
      mapping.set(r.from, r.to)
      reverse.set(r.to, r.from)
    }
  }
  if (mapping.size > 0) {
    for (const [from, to] of mapping) if (baseIds.has(to)) problems.push({ where: to, what: `redacted id was already in use before this change (would merge ${from} into another actor)` })
    // 被抹名的账号不能还留着原样的行（新旧文件都算）：拆成两个身份会多出独立票
    const left = new Set<string>()
    for (const file of listFiles(join(root, 'data', 'assertions'), (n) => n.endsWith('.jsonl'))) {
      for (const line of linesOf(readFileSync(file))) { const id = byIdOf(line); if (id && mapping.has(id)) left.add(id) }
    }
    for (const id of left) problems.push({ where: id, what: 'partial redaction: some lines of this account still carry the original id' })
  }
  // 与记录对账：换成代号的旧行不能比新记录写的条数多（多出来的就是搭着这次声明夹带的、没声明的抹名）。
  // 少是可以的：这个账号在基准之后才写进来的行也算在记录里，却不在基准里。
  if (redactedLines > 0) {
    if (counts.some((c) => c === null)) problems.push({ where: 'data/REDACTIONS.md', what: 'a new entry has no line count (expected "- <date>：<N> 条断言、<M> 行登录名快照"), so the redaction cannot be reconciled' })
    else if (redactedLines > declaredLines) problems.push({ where: 'data/REDACTIONS.md', what: `${redactedLines} existing lines were redacted, but the new entries in data/REDACTIONS.md record only ${declaredLines} (an undeclared redaction?)` })
  }
  return { compared: true, files: files.length, problems: named('append-only', problems) }
}
