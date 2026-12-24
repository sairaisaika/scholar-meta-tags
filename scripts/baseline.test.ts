/**
 * 检测基本盘：
 *   ① 分片：超过上限开下一片；读取合并排序与分片位置无关；「近两月」读到全部分片；
 *   ② 账本摘要：内容不变摘要不变，改一个字节摘要就变；
 *   ③ 只追加闸：追加通过；改一行、删一行、删文件都被抓到；声明过的抹名通过、没声明的不通过；没有基准如实说没比；基准不在历史里判失败；
 *   ④ 贡献包入库：验形、幂等、坏包整包拒绝、坏条目逐条报、dry-run 不写、名片问不成先不存；导出读回零问题；
 *   ⑤ 质量评估：模型建议对标准答案；没有标准答案如实为 null；标准答案行的验形；
 *   ⑥ 规模冒烟：三千篇、四万五千条断言，其中九百篇带名片与角色标签；导出读回零问题，邻居文件每篇一行、三圈都有内容。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildTagContribution } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { checkGoldRow, checkRepo } from './lib/check-data.js'
import { checkAppendOnly, isRedactionOf } from './lib/check-append-only.js'
import { checkExport, checkNeighbors } from './lib/check-export.js'
import { main as checkMain } from './check.js'
import { redact } from './redact.js'
import { main as evaluateMain, qualityOf } from './evaluate.js'
import { evaluateModels } from './lib/quality-core.js'
import { runExport } from './lib/export-run.js'
import { main as importMain, runImport } from './import.js'
import { currentModelTags } from './lib/export-core.js'
import { ROLES_MODEL } from './lib/export-neighbors.js'
import { answerOfNote } from './lib/import-core.js'
import type { NeighborIndex } from './lib/export-neighbors.js'
import { card, makeTempRepo } from './lib/test-fixtures.js'
import { annotationId, appendAssertions, appendWork, findEmail, ledgerOf, loadAssertions, loadGold, loadRecentAssertions, loadVocab, monthParts } from './lib/store.js'

const AT = '2026-11-23T00:00:00.000Z'
const person = (n: number, work: string, tag: string, at = AT): EvidenceAnnotation => {
  const base = { work_id: work, kind: 'tag' as const, op: 'add' as const, subject: `tag:${tag.toLowerCase()}`, by: { kind: 'person' as const, id: `gh:${1000 + n}`, tier: 'contributor' as const }, payload: { kind: 'tag' as const, tag }, source: { issue: n, form: 'annotate/1' } }
  return { id: annotationId(base), at, ...base, note: null, supersedes: null }
}
/**
 * 规模冒烟里带名片的篇数：在写这条测试的机器上（4 核，同时有别的进程占着一个核）整条测试十秒内能跑完的最大整百篇数。
 * 实测各三遍：800 篇 7.8–9.1 秒，900 篇 8.8–9.3 秒，1000 篇 10.8–11.1 秒（机器闲一些时 1000 篇也有过 8.6–9.0 秒，不稳，所以取 900）。
 * 找邻居是平方的，所以这个数不随便往上加。
 * 真实规模那一次不进每次提交的检查：`pnpm test:scale`（三千篇全带名片，要一两分钟），或自己定篇数
 * `SMT_SCALE_CARDED=<篇数> node --import tsx --test --test-name-pattern=规模冒烟 scripts/baseline.test.ts`。
 */
const SCALE_CARDED = 900
const SCALE_WORKS = 3000
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// @spec SMT-LEDGER-003
test('① 分片：超过上限开下一片；合并读取与分片无关；近两月读到全部分片', () => {
  const root = makeTempRepo()
  // 每行等长（编号都是三位），这样「一片 10 行」是确定的
  const rows = Array.from({ length: 30 }, (_, i) => person(100 + i, `doi:10.1000/s.${100 + i}`, 'ADHD', new Date(Date.parse(AT) + (100 + i) * 1000).toISOString()))
  const lineBytes = Buffer.byteLength(`${JSON.stringify(rows[0])}\n`)
  const cap = lineBytes * 10 + 5 // 一片装 10 行
  for (let i = 0; i < rows.length; i += 5) appendAssertions(rows.slice(i, i + 5), AT, root, cap)
  const parts = monthParts(AT, root)
  assert.deepEqual(parts.map((p) => p.split('/').pop()), ['11.jsonl', '11-002.jsonl', '11-003.jsonl'])
  assert.deepEqual(readdirSync(join(root, 'data', 'assertions', '2026')).sort(), ['11-002.jsonl', '11-003.jsonl', '11.jsonl'])
  const all = loadAssertions(root)
  assert.equal(all.bad.length, 0)
  assert.deepEqual(all.assertions.map((a) => a.id), rows.map((a) => a.id)) // 按 at 排序 ＝ 原顺序
  assert.equal(loadRecentAssertions(new Date(AT), root).length, 30)
  assert.equal(appendAssertions([], AT, root, cap), null)
  // 一批本身就超过上限：仍然整批写进同一片（不拆行），下一批再开新片
  const big = makeTempRepo()
  appendAssertions(rows, AT, big, cap)
  assert.equal(monthParts(AT, big).length, 1)
  appendAssertions([person(99, 'doi:10.1000/s.99', 'x')], AT, big, cap)
  assert.equal(monthParts(AT, big).length, 2)
})

// @spec SMT-LEDGER-002
test('② 账本摘要：稳定；改一个字节就变', () => {
  const root = makeTempRepo()
  appendAssertions([person(1, 'doi:10.1000/l.1', 'ADHD'), person(2, 'doi:10.1000/l.1', 'ADHD')], AT, root)
  const a = ledgerOf(root)
  assert.deepEqual([a.files.length, a.assertions, a.files[0]!.path, a.files[0]!.lines], [1, 2, 'data/assertions/2026/11.jsonl', 2])
  assert.deepEqual(ledgerOf(root), a)
  const file = join(root, a.files[0]!.path)
  writeFileSync(file, readFileSync(file, 'utf8').replace('ADHD', 'ADHd'))
  assert.notEqual(ledgerOf(root).digest, a.digest)
  const out = runExport({ root, out: 'export/v1', now: new Date(AT), sourceCommit: 'x', repository: '', maintainers: [] })
  assert.deepEqual(JSON.parse(readFileSync(join(out.outDir, 'ledger.json'), 'utf8')), ledgerOf(root))
})

// @spec SMT-LEDGER-001, SMT-LEDGER-007
test('③ 只追加闸', () => {
  const root = makeTempRepo()
  git(root, 'init', '-q', '-b', 'main')
  appendAssertions([person(1, 'doi:10.1000/a.1', 'ADHD'), person(2, 'doi:10.1000/a.1', 'ADHD'), person(3, 'doi:10.1000/a.2', 'Sleep')], AT, root)
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD')
  const file = join(root, 'data', 'assertions', '2026', '11.jsonl')
  const original = readFileSync(file, 'utf8')

  // 追加：通过
  appendAssertions([person(4, 'doi:10.1000/a.3', 'CBT')], AT, root)
  assert.deepEqual(checkAppendOnly(root, base), { compared: true, files: 1, problems: [] })

  // 改一行
  writeFileSync(file, original.replace('"ADHD"', '"adhd!"'))
  assert.ok(checkAppendOnly(root, base).problems.some((p) => /11\.jsonl:1$/.test(p.where) && /existing line was changed/.test(p.what)))
  // 删一行
  writeFileSync(file, original.split('\n').slice(1).join('\n'))
  assert.ok(checkAppendOnly(root, base).problems.some((p) => /lines were removed \(3 → 2\)/.test(p.what)))
  // 删文件
  rmSync(file)
  assert.ok(checkAppendOnly(root, base).problems.some((p) => /was deleted/.test(p.what)))

  // 抹名：by.id 换成 redacted:<12 hex>
  const redacted = original.split('"gh:1001"').join('"redacted:0123456789ab"')
  writeFileSync(file, redacted)
  assert.ok(isRedactionOf(original.split('\n')[0]!, redacted.split('\n')[0]!))
  assert.ok(checkAppendOnly(root, base).problems.length > 0) // 没在 REDACTIONS.md 里声明 ⇒ 不通过
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), `${readFileSync(join(root, 'data', 'REDACTIONS.md'), 'utf8')}- 2026-11-23：1 条\n`)
  assert.deepEqual(checkAppendOnly(root, base).problems, [])
  // 声明了抹名也不能顺手改别的字段
  writeFileSync(file, redacted.replace('"ADHD"', '"adhd!"'))
  assert.ok(checkAppendOnly(root, base).problems.some((p) => /beyond a redaction/.test(p.what)))
  assert.equal(isRedactionOf('{"by":{"id":"gh:1"},"x":1}', '{"by":{"id":"redacted:0123456789ab"},"x":2}'), false)
  assert.equal(isRedactionOf('{"by":{"id":"gh:1"}}', '{"by":{"id":"gh:2"}}'), false)

  // 中间插空行也是改写（文件不再是字节前缀）
  writeFileSync(file, original.replace('\n', '\n\n'))
  assert.ok(checkAppendOnly(root, base).problems.length > 0)
  // 抹名必须整体自洽：REDACTIONS.md 只加空白不算声明
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), '# 抹名记录\n\n \n')
  writeFileSync(file, redacted)
  assert.ok(checkAppendOnly(root, base).problems.length > 0)
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), '# 抹名记录\n\n- 2026-11-23：1 条\n')
  // 把两个账号并成一个新 id（会少一票）
  writeFileSync(file, original.split('"gh:1001"').join('"redacted:0123456789ab"').split('"gh:1002"').join('"redacted:0123456789ab"'))
  assert.ok(checkAppendOnly(root, base).problems.some((p) => /inconsistent redaction/.test(p.what)))
  // 把一个账号的两行换成两个新 id（会多一票）：先让 gh:1001 有两行
  const twoLines = `${original}${JSON.stringify(person(1, 'doi:10.1000/a.9', 'Sleep'))}\n`
  writeFileSync(file, twoLines); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'second line'); const base2 = git(root, 'rev-parse', 'HEAD')
  const firstOnly = twoLines.replace('"gh:1001"', '"redacted:0123456789ab"')
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), '# 抹名记录\n\n- 2026-11-23：1 条\n- 2026-11-24：1 条\n') // 相对 base2 新增一行 ＝ 声明
  writeFileSync(file, firstOnly)
  assert.ok(checkAppendOnly(root, base2).problems.some((p) => /partial redaction/.test(p.what)))
  writeFileSync(file, firstOnly.replace('"gh:1001"', '"redacted:ba9876543210"'))
  assert.ok(checkAppendOnly(root, base2).problems.some((p) => /inconsistent redaction/.test(p.what)))
  // 换成一个此前已经在用的 redacted id（并进别人）
  writeFileSync(file, twoLines.split('"gh:1002"').join('"redacted:0123456789ab"')); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'earlier redaction'); const base3 = git(root, 'rev-parse', 'HEAD')
  writeFileSync(join(root, 'data', 'REDACTIONS.md'), '# 抹名记录\n\n- 2026-11-23：1 条\n- 2026-11-24：1 条\n- 2026-11-25：2 条\n')
  writeFileSync(file, readFileSync(file, 'utf8').split('"gh:1001"').join('"redacted:0123456789ab"'))
  assert.ok(checkAppendOnly(root, base3).problems.some((p) => /already in use/.test(p.what)))
  // 真的抹名脚本产出的改动通过（全部行、一个新 id）
  git(root, 'checkout', '-q', '--', '.')
  const r = redact('gh:1001', 'salt', root, new Date(AT))
  assert.equal(r.replaced, 2)
  assert.deepEqual(checkAppendOnly(root, base3).problems, [])

  // 没有基准：如实说没比；基准不在历史里：判失败
  git(root, 'checkout', '-q', '--', '.')
  assert.deepEqual(checkAppendOnly(root, '0000000000000000000000000000000000000000'), { compared: false, files: 0, problems: [] })
  assert.deepEqual(checkAppendOnly(root, ''), { compared: false, files: 0, problems: [] })
  const gone = checkAppendOnly(root, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')
  assert.equal(gone.compared, false)
  assert.ok(gone.problems.some((p) => /not in this history/.test(p.what)))
})

// @spec SMT-LEDGER-010
test('③d 只追加闸：换成代号的旧行比抹名记录写的条数多 ⇒ 失败；记录读不出条数 ⇒ 失败', () => {
  const root = makeTempRepo()
  git(root, 'init', '-q', '-b', 'main')
  appendAssertions([person(50, 'doi:10.1000/r.1', 'ADHD'), person(50, 'doi:10.1000/r.2', 'Sleep'), person(51, 'doi:10.1000/r.1', 'ADHD'), person(52, 'doi:10.1000/r.3', 'CBT')], AT, root)
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD')
  const file = join(root, 'data', 'assertions', '2026', '11.jsonl')
  const record = join(root, 'data', 'REDACTIONS.md')
  const recordBase = readFileSync(record, 'utf8')
  // 真的抹名：记录写 2 条，换掉 2 行 ⇒ 通过
  assert.equal(redact('gh:1050', 'pepper', root, new Date(AT)).replaced, 2)
  assert.match(readFileSync(record, 'utf8'), /：2 条断言/)
  assert.deepEqual(checkAppendOnly(root, base).problems, [])
  // 搭着这次声明，手工把另一个账号的行也换成自编的代号：记录 2 条、实际 3 条 ⇒ 失败，并说出两个数
  const redacted = readFileSync(file, 'utf8')
  writeFileSync(file, redacted.split('"gh:1051"').join('"redacted:aaaaaaaaaaaa"'))
  assert.deepEqual(checkAppendOnly(root, base).problems.map((p) => [p.where, p.what]), [['data/REDACTIONS.md', '3 existing lines were redacted, but the new entries in data/REDACTIONS.md record only 2 (an undeclared redaction?)']])
  // 记录里也补上这一条 ⇒ 是声明过的，通过
  writeFileSync(record, `${readFileSync(record, 'utf8')}- 2026-11-23：1 条断言、0 行登录名快照\n`)
  assert.deepEqual(checkAppendOnly(root, base).problems, [])
  // 新加的记录读不出条数 ⇒ 失败（没法对账）
  writeFileSync(record, `${recordBase}- 抹掉了一个人\n`)
  assert.ok(checkAppendOnly(root, base).problems.some((p) => p.where === 'data/REDACTIONS.md' && /no line count/.test(p.what)))
  // 记录写的条数比基准里换掉的多（比如那个账号还有基准之后才写进来的行）⇒ 通过
  writeFileSync(file, redacted)
  writeFileSync(record, `${recordBase}- 2026-11-23：5 条断言、1 行登录名快照\n`)
  assert.deepEqual(checkAppendOnly(root, base).problems, [])
})

// @spec SMT-LEDGER-004
test('③c 断言目录里名字不合规的文件被结构闸指出；邮箱扫描在长文件上也快', () => {
  const root = makeTempRepo()
  mkdirSync(join(root, 'data', 'assertions', '2026'), { recursive: true })
  writeFileSync(join(root, 'data', 'assertions', '2026', '11-补.jsonl'), '')
  writeFileSync(join(root, 'data', 'assertions', '2026', '13.jsonl'), '')
  const odd = checkRepo(root).filter((p) => /unexpected file under data\/assertions/.test(p.what)).map((p) => p.where.split('/').pop()).sort()
  assert.deepEqual(odd, ['11-补.jsonl', '13.jsonl'])
  assert.equal(findEmail('contact a.b+c@d-e.org now'), 'a.b+c@d-e.org')
  assert.equal(findEmail('@ handle @x and a@b'), null)
  assert.equal(findEmail('gh:12345'), null)
  const t0 = Date.now()
  assert.equal(findEmail('a'.repeat(400_000)), null)
  assert.equal(findEmail(`${'a'.repeat(400_000)}@`), null)
  assert.ok(Date.now() - t0 < 2000)
})

// @spec SMT-LEDGER-001
test('③b 结构闸命令：--append-only 的退出码', async () => {
  const root = makeTempRepo()
  git(root, 'init', '-q', '-b', 'main')
  appendAssertions([person(1, 'doi:10.1000/c.1', 'ADHD')], AT, root)
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD')
  assert.equal(await checkMain(['--root', root, '--append-only', base]), 0)
  const file = join(root, 'data', 'assertions', '2026', '11.jsonl')
  writeFileSync(file, readFileSync(file, 'utf8').replace('"ADHD"', '"other"'))
  assert.equal(await checkMain(['--root', root, '--append-only', base]), 1)
})

// @spec SMT-IMPORT-001
test('④ 贡献包入库：验形、幂等、整包拒绝、逐条问题、dry-run、名片', async () => {
  const root = makeTempRepo()
  mkdirSync(join(root, 'imports'), { recursive: true })
  const pkg = buildTagContribution({ id: 'my-llm', version: '2026-11' }, [
    { work_id: 'doi:10.1000/i.1', suggestions: [{ tag_key: 'adhd', label: 'ADHD', confidence: 0.9, rationale: null }, { tag_key: 'sleep', label: 'Sleep', confidence: null, rationale: null }] },
    { work_id: 'https://doi.org/10.1000/I.2', suggestions: [{ tag_key: 'cbt', label: 'CBT', confidence: 0.2, rationale: null }, { tag_key: 'insomnia', label: 'Insomnia', confidence: 0.8, rationale: null }] },
  ])
  writeFileSync(join(root, 'imports', 'a-good.json'), JSON.stringify({ ...pkg, items: [...pkg.items, { work_id: 'not a work', tags: [{ tag: 'x', confidence: 1 }] }] }))
  writeFileSync(join(root, 'imports', 'b-broken.json'), '{not json')
  writeFileSync(join(root, 'imports', 'c-bad-id.json'), JSON.stringify({ ...pkg, tagger: { id: 'Someone/Model', version: '1' } }))
  writeFileSync(join(root, 'imports', 'd-no-tagger.json'), JSON.stringify({ items: [] }))

  writeFileSync(join(root, 'imports', 'e@x.co.json'), JSON.stringify(pkg))
  writeFileSync(join(root, 'imports', 'f-ctrl.json'), JSON.stringify({ ...pkg, tagger: { id: 'my-llm', version: '1\n::error::x' } }))
  // 仓里已有的样本模型 id 不许被贡献包冒用
  const sampleBase = { work_id: 'doi:10.1000/i.0', kind: 'tag' as const, op: 'add' as const, subject: 'tag:x', by: { kind: 'model' as const, id: 'smt-vocab-keywords', tier: 'model' as const, model_version: '1' }, payload: { kind: 'tag' as const, tag: 'x' }, source: { sample: 'openalex:T1', form: 'sample/1' } }
  appendAssertions([{ id: annotationId(sampleBase), at: '2026-10-31T00:00:00.000Z', ...sampleBase, note: null, supersedes: null }], '2026-10-31T00:00:00Z', root)
  writeFileSync(join(root, 'imports', 'g-reserved.json'), JSON.stringify({ ...pkg, tagger: { id: 'smt-vocab-keywords', version: '9' } }))

  const dry = await runImport({ root, dry: true, now: () => new Date(AT), log: () => {} })
  assert.equal(loadAssertions(root).assertions.length, 1) // dry-run 不写（只有上面那条样本断言）
  assert.deepEqual(dry.packages.map((p) => [p.file, p.refused]), [
    ['imports/a-good.json', null], ['imports/b-broken.json', 'not_json'], ['imports/c-bad-id.json', 'bad_model_id'], ['imports/d-no-tagger.json', 'bad_tagger'],
    ['imports/e@x.co.json', 'bad_file_name'], ['imports/f-ctrl.json', 'bad_tagger'], ['imports/g-reserved.json', 'reserved_model_id'],
  ])
  // 有整包被拒 ⇒ 这次运行什么都不写、退出码 1（坏包留着会一直报警）
  const blocked = await runImport({ root, now: () => new Date(AT), log: () => {} })
  assert.deepEqual([blocked.added, blocked.files.length, loadAssertions(root).assertions.length], [0, 0, 1])
  assert.equal(await importMain(['--root', root], {}), 1)
  for (const f of ['b-broken.json', 'c-bad-id.json', 'd-no-tagger.json', 'e@x.co.json', 'f-ctrl.json', 'g-reserved.json']) rmSync(join(root, 'imports', f))
  const good = dry.packages[0]!
  // 低于门槛（0.2 < 0.5）的那条被丢；坏作品键逐条报
  assert.deepEqual([good.works, good.suggestions, good.added, good.existing, good.dropped.below_threshold], [2, 3, 3, 0, 1])
  assert.ok(good.issues.some((i) => i.code === 'bad_work_id' && i.index === 2))

  const asked: string[] = []
  const openalex = { async fetchCard(ref: { kind: string; value: string }) { asked.push(ref.value); return ref.value.endsWith('i.1') ? { kind: 'error' as const } : { kind: 'not_found' as const } }, async listCards() { return [] } }
  const first = await runImport({ root, now: () => new Date(AT), cards: 10, openalex: openalex as never, log: () => {} })
  assert.equal(first.added, 3)
  const stored = loadAssertions(root).assertions.filter((a) => a.source.form === 'import/1')
  assert.equal(stored.length, 3)
  assert.ok(stored.every((a) => a.by.kind === 'model' && a.by.tier === 'model' && a.by.id === 'my-llm' && a.by.model_version === '2026-11' && a.source.form === 'import/1'))
  assert.deepEqual(stored.map((a) => a.work_id).sort(), ['doi:10.1000/i.1', 'doi:10.1000/i.1', 'doi:10.1000/i.2'])
  // note 里记着来源文件、置信度（有的话）与回答指纹；同一条 item 写出来的各行指纹相同
  assert.ok(stored.some((a) => /^import:a-good\.json;confidence=0\.9;answer=[0-9a-f]{12}$/.test(a.note ?? '')) && stored.some((a) => /^import:a-good\.json;answer=[0-9a-f]{12}$/.test(a.note ?? '')))
  assert.equal(new Set(stored.filter((a) => a.work_id === 'doi:10.1000/i.1').map((a) => answerOfNote(a.note))).size, 1)
  assert.equal(new Set(stored.map((a) => a.at)).size, 3) // 时间严格递增
  // 名片：问不成的先不存（外部源失败 ≠ 没有这篇），查无的存一张空名片
  assert.equal(asked.length, 2)
  assert.equal(first.cards, 1)
  assert.equal(checkRepo(root).length, 0)
  // 上次没问成的那篇，下次运行接着补（即使这次没有新断言）
  asked.length = 0
  const retry = await runImport({ root, now: () => new Date(AT), cards: 10, openalex: { async fetchCard(ref: { value: string }) { asked.push(ref.value); return { kind: 'not_found' as const } }, async listCards() { return [] } } as never, log: () => {} })
  assert.deepEqual([retry.added, retry.cards, asked.length], [0, 1, 1])

  // 幂等：重跑不多写；换大小写写法重报也不多写（按标签键判，不按写法）
  const again = await runImport({ root, now: () => new Date('2026-11-24T00:00:00Z'), log: () => {} })
  assert.deepEqual([again.added, again.packages[0]!.existing], [0, 3])
  const lower = { ...pkg, items: pkg.items.map((it) => ({ ...it, tags: it.tags.map((t) => ({ ...t, tag: t.tag.toLowerCase() })) })) }
  writeFileSync(join(root, 'imports', 'a-good.json'), JSON.stringify(lower))
  assert.equal((await runImport({ root, now: () => new Date('2026-11-25T00:00:00Z'), log: () => {} })).added, 0)
  assert.equal(loadAssertions(root).assertions.filter((a) => a.source.form === 'import/1').length, 3)
  // 同一个模型的另一个包也回答同一篇 ⇒ 后一个包整包拒绝、这次什么都不写（否则两个回答每天轮流生效）
  const v2 = { ...pkg, tagger: { id: 'my-llm', version: '2026-12' }, items: [{ ...pkg.items[0]!, tags: pkg.items[0]!.tags.filter((t) => t.tag !== 'Sleep') }, pkg.items[1]!] }
  writeFileSync(join(root, 'imports', 'a-good-v2.json'), JSON.stringify(v2))
  const clash = await runImport({ root, now: () => new Date('2026-12-01T00:00:00Z'), log: () => {} })
  assert.deepEqual([clash.added, clash.packages.map((p) => p.refused)], [0, [null, 'overlapping_package']]) // 按文件名顺序，a-good-v2.json 在前
  // 出新版本的包时把旧包拿走。这一版对 i.1 不再给 Sleep：i.1 的回答变了，整组重写（旧行留着）；
  // i.2 的回答没变，一行不写——换版本不该把没变的重写一遍
  rmSync(join(root, 'imports', 'a-good.json'))
  const next = await runImport({ root, now: () => new Date('2026-12-01T00:00:00Z'), log: () => {} })
  assert.deepEqual([next.added, next.packages[0]!.existing], [1, 1])
  const all = loadAssertions(root).assertions.filter((a) => a.source.form === 'import/1')
  assert.equal(all.length, 4)
  assert.equal(new Set(all.map((a) => a.id)).size, 4) // i.1 的 ADHD 在两个版本下是两条断言、两个 id
  assert.equal((await runImport({ root, now: () => new Date('2026-12-02T00:00:00Z'), log: () => {} })).added, 0)
  // 生效的只有最后写进来的那一组：i.1 上 Sleep 退场，版本标的是 2026-12；i.2 没重写，标的仍是第一次给出这个回答的版本
  const current = () => currentModelTags(loadAssertions(root).assertions).get('doi:10.1000/i.1')!.get('my-llm')!
  assert.deepEqual([current().version, [...current().tags.keys()]], ['2026-12', ['adhd']])
  assert.equal(currentModelTags(loadAssertions(root).assertions).get('doi:10.1000/i.2')!.get('my-llm')!.version, '2026-11')
  // 同一个版本、只改了置信度：也是新回答，整组重写；写入时刻排在账本里所有行之后（即使时钟比上次入库还早）
  const v2b = { ...v2, items: [{ ...v2.items[0]!, tags: [{ tag: 'ADHD', confidence: 0.6 }] }, v2.items[1]!] }
  writeFileSync(join(root, 'imports', 'a-good-v2.json'), JSON.stringify(v2b))
  const lastAt = loadAssertions(root).assertions.at(-1)!.at
  const changed = await runImport({ root, now: () => new Date('2026-10-01T00:00:00Z'), log: () => {} })
  assert.equal(changed.added, 1)
  assert.ok(loadAssertions(root).assertions.at(-1)!.at > lastAt)
  assert.match(current().tags.get('adhd')!.note ?? '', /confidence=0\.6;/)
  // 改回去：同样生效（不靠谁记得改版本号）
  writeFileSync(join(root, 'imports', 'a-good-v2.json'), JSON.stringify(v2))
  assert.equal((await runImport({ root, now: () => new Date('2026-12-05T00:00:00Z'), log: () => {} })).added, 1)
  assert.match(current().tags.get('adhd')!.note ?? '', /confidence=0\.9;/)
  const ids = loadAssertions(root).assertions.map((a) => a.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(checkRepo(root).length, 0)
  // 导出：模型层不计票；读回零问题
  const out = runExport({ root, out: 'export/v1', now: new Date(AT), sourceCommit: 'x', repository: '', maintainers: [] })
  assert.deepEqual(out.issues, [])
  assert.equal(out.files.manifest.counts.accepted, 0)
  // 模型建议不进作品分片，只进旁路文件；闸里另数一遍对得上
  assert.ok(out.files.export.works.every((w) => w.tags.length === 0 && w.pending.length === 0))
  assert.deepEqual(out.files.suggestions.index.counts, { works: 3, suggestions: 3, models: { 'my-llm': 2, 'smt-vocab-keywords': 1 } })
  assert.deepEqual(checkExport(out.outDir, root), [])
})

// @spec SMT-QUALITY-001
test('⑤ 质量评估：模型建议对标准答案；没有标准答案为 null；标准答案行验形', async () => {
  const root = makeTempRepo()
  mkdirSync(join(root, 'imports'), { recursive: true })
  mkdirSync(join(root, 'data', 'gold'), { recursive: true })
  const sug = (tag: string) => ({ tag_key: tag.toLowerCase(), label: tag, confidence: 0.9, rationale: null })
  writeFileSync(join(root, 'imports', 'm.json'), JSON.stringify(buildTagContribution({ id: 'model-a', version: '1' }, [
    { work_id: 'doi:10.1000/g.1', suggestions: [sug('ADHD'), sug('Sleep')] },
    { work_id: 'doi:10.1000/g.2', suggestions: [sug('CBT')] },
    { work_id: 'doi:10.1000/g.9', suggestions: [sug('Outside')] },
  ])))
  await runImport({ root, now: () => new Date(AT), log: () => {} })
  const none = evaluateModels(loadAssertions(root).assertions, loadGold(root).rows)
  assert.deepEqual(none.gold, { works: 0, annotators: 0 })
  assert.deepEqual([none.models[0]!.id, none.models[0]!.quality.micro.precision, none.models[0]!.quality.coverage], ['model-a', null, null])

  const gold = [
    { work_id: 'doi:10.1000/g.1', tags: ['ADHD'], by: 'gh:1', at: '2026-11-01T00:00:00Z' },
    { work_id: 'doi:10.1000/g.1', tags: ['ADHD', 'Children'], design: 'rct', by: 'gh:1', at: '2026-11-20T00:00:00Z' }, // 同一篇最新一行生效
    { work_id: 'doi:10.1000/g.2', tags: ['Wrong'], by: 'gh:2', at: '2026-11-20T03:00:00Z' },
    { work_id: 'doi:10.1000/g.2', tags: [], by: 'gh:2', at: '2026-11-20T12:00:00+08:00' }, // 04:00Z，比上一行晚：按时刻比，不按字符串比
  ]
  writeFileSync(join(root, 'data', 'gold', 'adhd.jsonl'), gold.map((g) => JSON.stringify(g)).join('\n') + '\n')
  assert.equal(checkRepo(root).length, 0)
  const q = evaluateModels(loadAssertions(root).assertions, loadGold(root).rows)
  assert.deepEqual(q.gold, { works: 2, annotators: 2 })
  const m = q.models[0]!.quality
  // g.1：ADHD 命中、Sleep 多给、Children 漏掉；g.2：标准答案为空，CBT 多给；g.9 不在标准答案里，不算
  assert.deepEqual([m.micro.tp, m.micro.fp, m.micro.fn], [1, 2, 1])
  assert.deepEqual(m.works, { gold: 2, predicted: 3, with_predictions: 2 })
  // pnpm evaluate 的输出：有标准答案时给出精确率、召回率、F1（人话与数字），以及社区裁决对标准答案那一节
  const printed: string[] = []
  const realLog = console.log
  console.log = (...a: unknown[]) => { printed.push(a.join(' ')) }
  try { assert.equal(await evaluateMain(['--root', root]), 0) } finally { console.log = realLog }
  const report = printed.join('\n')
  assert.match(report, /标准答案：2 篇，2 位标注人/)
  assert.ok(report.includes('model-a @ 1\n  精确率 33.3% · 召回率 50% · F1 40%（命中 1，多给 2，漏掉 1）'), report)
  assert.match(report, /社区裁决对标准答案（标准答案里已有标签裁决的作品 0 篇）\n\s+标准答案里的作品，社区还没有裁决出任何标签。/)
  assert.ok(!report.includes('还没有标准答案'))
  const out = runExport({ root, out: 'export/v1', now: new Date(AT), sourceCommit: 'x', repository: '', maintainers: [] })
  assert.ok(existsSync(join(out.outDir, 'quality.json')))
  const written = JSON.parse(readFileSync(join(out.outDir, 'quality.json'), 'utf8'))
  assert.deepEqual(written.models, JSON.parse(JSON.stringify(q.models)))
  assert.deepEqual(written, JSON.parse(JSON.stringify(qualityOf(root)))) // pnpm evaluate 与导出写的是同一份
  // 社区还没有任何裁决：如实是「没有预测」，不是 0 分
  assert.deepEqual([written.consensus.works, written.consensus.tags.works.with_predictions, written.consensus.tags.micro.precision, written.consensus.design.n], [0, 0, null, 0])

  // 抹名也换掉标准答案里的标注人
  redact('gh:2', 'salt', root, new Date(AT))
  assert.ok(loadGold(root).rows.every((g) => g.by !== 'gh:2'))
  assert.ok(loadGold(root).rows.some((g) => /^redacted:[0-9a-f]{12}$/.test(g.by)))
  assert.equal(checkRepo(root).length, 0)

  assert.deepEqual(checkGoldRow({ work_id: 'doi:10.1000/x', tags: ['a'], by: 'gh:1', at: AT }, 'g'), [])
  assert.ok(checkGoldRow({ work_id: 'nope', tags: [], by: 'gh:1', at: AT }, 'g').length > 0)
  const bad = checkGoldRow({ work_id: 'doi:10.1000/x', tags: [''], design: 'made_up', by: 'someone', at: 'yesterday' }, 'g').map((p) => p.what).join(' | ')
  assert.match(bad, /valid tags/); assert.match(bad, /engine vocabulary/); assert.match(bad, /gh:<digits>/); assert.match(bad, /ISO time/)
})

/**
 * 规模冒烟的夹具：三千篇作品、四万五千条贡献者断言（线性的那部分：分片、裁决、读回），
 * 其中前 `carded` 篇带名片，角色模型读过其中十分之九——找邻居只算有名片的作品，而且是逐篇与其余每一篇比（平方），
 * 没有名片的夹具走不到那一步。角色标签全部取自仓里的词表（干预、对照、研究对象、结局），所以各篇之间真的对得上。
 */
function scaleFixture(root: string, carded: number): void {
  const rows: EvidenceAnnotation[] = []
  for (let i = 0; i < SCALE_WORKS; i++) for (let t = 0; t < 5; t++) for (let k = 0; k < 3; k++) rows.push(person((i * 3 + t + k * 997) % 3000, `doi:10.5555/scale.${i}`, `Topic ${(i * 7 + t * 13) % 400}`, new Date(Date.parse(AT) + rows.length).toISOString()))
  const en = (facet: string) => loadVocab(root).concepts.filter((c) => c.facet === facet && c.status === 'active').map((c) => c.label.en ?? '').filter(Boolean)
  const [ivs, pops, outs] = [en('intervention'), en('population'), en('outcome')]
  const role = (work: string, tag: string): EvidenceAnnotation => {
    const base = { work_id: work, kind: 'tag' as const, op: 'add' as const, subject: `tag:${tag.toLowerCase()}`, by: { kind: 'model' as const, id: ROLES_MODEL, tier: 'model' as const, model_version: '1' }, payload: { kind: 'tag' as const, tag }, source: { form: 'sample/1' } }
    return { id: annotationId(base), at: AT, ...base, note: null, supersedes: null }
  }
  for (let i = 0; i < carded; i++) {
    const work = `doi:10.5555/scale.${i}`
    const iv = ivs[i % ivs.length]!
    const pop = pops[(i * 5) % pops.length]!
    const out = outs[(i * 11) % outs.length]!
    // 名片：标题、主题、外部索引的词（MeSH 给研究对象与设计词，关键词给结局）；不带摘要
    appendWork({
      work_id: work, aliases: [`openalex:W${7_000_000 + i}`], snapshot_at: AT, snapshot_source: 'openalex',
      card: { ...card, id: `openalex:W${7_000_000 + i}`, doi: work.slice(4), pmid: null, title: `${iv} for ${pop}: study ${i}`, year: 2000 + (i % 25), abstract: null, publication_type: i % 9 === 0 ? 'review' : 'article',
        topics: [{ id: `openalex:T${10_000 + (i % 6)}`, display_name: `Scale topic ${i % 6}` }], keywords: [out], mesh: [pop, ...(i % 3 === 0 ? ['Randomized Controlled Trial'] : i % 3 === 1 ? ['Cohort Studies'] : [])] },
    }, root)
    // 角色模型没读的那十分之一（多半没有摘要）：只靠名片上的词分组
    if (i % 10 === 9) continue
    rows.push(role(work, iv), role(work, pop), role(work, out), role(work, outs[(i * 11 + 3) % outs.length]!))
    if (i % 2 === 0) rows.push(role(work, `vs ${i % 4 === 0 ? 'Placebo' : ivs[(i + 7) % ivs.length]!}`))
  }
  // 同一人对同一篇同一标签重复的去掉（id 相同）
  const unique = [...new Map(rows.map((r) => [r.id, r])).values()]
  for (let i = 0; i < unique.length; i += 5000) appendAssertions(unique.slice(i, i + 5000), AT, root, 4 * 1024 * 1024)
}

// @spec SMT-EXPORT-005
test('⑥ 规模冒烟：三千篇、四万五千条断言，其中九百篇带名片与角色标签——导出读回零问题，找邻居真的算了', (t) => {
  const root = makeTempRepo()
  const carded = Number(process.env.SMT_SCALE_CARDED ?? SCALE_CARDED)
  assert.ok(Number.isInteger(carded) && carded > 0 && carded <= SCALE_WORKS, `SMT_SCALE_CARDED 要是 1 到 ${SCALE_WORKS} 的整数`)
  scaleFixture(root, carded)
  assert.ok(monthParts(AT, root).length >= 3)
  const t0 = Date.now()
  const out = runExport({ root, out: 'export/v1', now: new Date(AT), sourceCommit: 'x', repository: '', maintainers: [] })
  const ms = Date.now() - t0
  assert.deepEqual(out.issues, [])
  assert.equal(out.files.manifest.counts.works, SCALE_WORKS)
  // 找邻居真的算了：带名片的每一篇在邻居文件里都有一行，写出来的文件非空，结构闸读回零问题
  const index = JSON.parse(readFileSync(join(out.outDir, 'neighbors.json'), 'utf8')) as NeighborIndex
  assert.equal(index.counts.works, carded)
  assert.ok(index.shards.length > 0 && index.shards.every((s) => s.works > 0 && readFileSync(join(out.outDir, s.path), 'utf8').length > 0))
  const nb = [...out.files.neighbors.shards.values()].flat()
  assert.equal(nb.length, carded)
  assert.deepEqual(checkNeighbors(out.outDir), [])
  // 每一圈都有内容（核心、相近、相关），每一篇都至少有一个邻居，不是空转
  const having = (ring: 'core' | 'near' | 'related') => nb.filter((r) => r.counts[ring] > 0).length
  for (const ring of ['core', 'near', 'related'] as const) assert.ok(having(ring) > 0, `${ring} 圈是空的`)
  assert.ok(nb.every((r) => r.neighbors.length > 0), '有作品一个邻居都没有')
  assert.ok(index.counts.with_two_groups >= carded * 0.8 && index.counts.with_core > 0)
  // 时间只在默认篇数时卡，而且卡得宽（六十秒，慢的运行器也过得去）：这条测试守的是「走到了找邻居」，不是速度。
  // 换了篇数（真实规模那一次）不卡时间，把耗时与各圈的篇数印出来——走测试运行器的诊断通道，不直接往标准输出写
  // （测试进程往标准输出写会冲坏它与运行器之间的通道）
  if (carded === SCALE_CARDED) assert.ok(ms < 60_000, `导出用了 ${ms} 毫秒`)
  else t.diagnostic(`规模冒烟：${carded} 篇带名片，导出 ${ms} 毫秒；有核心 / 相近 / 相关邻居的篇数 ${having('core')} / ${having('near')} / ${having('related')}`)
})
