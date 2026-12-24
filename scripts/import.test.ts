/**
 * 贡献包入库的报告：坏条目逐条说出是哪一条、为什么；整包拒绝说清哪里不对；扩展名不对的文件不悄悄跳过；
 * 包里有邮箱试运行就拦；作品键的值不成形不收；契约版本只作说明。
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { EvidenceAnnotation } from 'scholar-meta'
import { annotationId, loadAssertions, loadConfig } from './lib/store.js'
import { checkSources, importRulesOf, planAssertions, replayLedger } from './lib/import-core.js'
import { makeTempRepo } from './lib/test-fixtures.js'
import { main as importMain, runImport } from './import.js'
import { checkRepo } from './lib/check-data.js'

const AT = '2026-12-01T00:00:00Z'
const tagger = { id: 'item-model', version: '1' }

function repo(files: Record<string, unknown>): string {
  const root = makeTempRepo()
  mkdirSync(join(root, 'imports'), { recursive: true })
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, 'imports', name, '..'), { recursive: true })
    writeFileSync(join(root, 'imports', name), typeof body === 'string' ? body : JSON.stringify(body))
  }
  return root
}
async function run(root: string, dry = true) {
  const lines: string[] = []
  const r = await runImport({ root, dry, now: () => new Date(AT), log: (s) => lines.push(...s.split('\n')) })
  return { ...r, lines, text: lines.join('\n') }
}
const stored = (root: string) => loadAssertions(root).assertions.filter((a) => a.source.form === 'import/1')

// @spec SMT-IMPORT-004
test('坏条目逐条说出是第几条、哪一篇、为什么；没收下的标签点名并说原因', async () => {
  const many = Array.from({ length: 21 }, (_, i) => ({ tag: `T${i}`, confidence: 0.9 }))
  const root = repo({
    'items.json': {
      tagger,
      items: [
        { work_id: 'doi:10.1177/10870547251344731', tags: [{ tag: 'ADHD', confidence: 0.9 }] },
        { work_id: 'isbn:12345', tags: [{ tag: 'ADHD', confidence: 0.9 }] },
        { work_id: 'doi:10.1000/x.3', tags: 'ADHD' },
        { work_id: 'not a work', tags: [{ tag: 'x', confidence: 1 }] },
        { work_id: 'https://doi.org/10.1177/10870547251344731', tags: [{ tag: 'Sleep', confidence: 0.9 }] },
        { work_id: 'doi:10.1000/x.6', tags: many },
        { work_id: 'doi:10.1000/x.7', tags: [{ tag: 'Kept', confidence: 0.9 }, { tag: 'Low', confidence: 0.2 }, { tag: '', confidence: 0.9 }, 'bare string'] },
        { work_id: 'doi:10.1000/x.8', tags: [{ tag: 'Over', confidence: 1.7 }, { tag: 'Under', confidence: 'high' }] },
      ],
    },
  })
  const dry = await run(root)
  const p = dry.packages[0]!
  assert.equal(p.refused, null)
  // 汇总行还在，下面每个坏条目各一行：包里的第几条（从 1 数）、原样的作品键、一句原因
  assert.match(dry.text, /^imports\/items\.json：模型 item-model@1 · 4 篇/m)
  const line = (n: number) => dry.lines.find((l) => l.includes(`第 ${n} 条`)) ?? ''
  assert.match(line(2), /isbn:12345/)
  assert.match(line(2), /只认 doi: \/ openalex: \/ pmid:/)
  assert.match(line(3), /doi:10\.1000\/x\.3/)
  assert.match(line(3), /tags 不是数组/)
  assert.match(line(4), /not a work/)
  assert.match(line(4), /作品键认不出来/)
  assert.match(line(5), /与包里前面的条目是同一篇/)
  // 超上限：留下置信度最高的 20 个（并列时按标签键的字典序），说出没收的是哪一个
  assert.match(line(6), /收下 20 个/)
  assert.match(line(6), /"T9"（超出每篇 20 个的上限）/)
  assert.match(line(7), /"Low"（置信度 0\.2 低于门槛 0\.5）/)
  assert.match(line(7), /""（标签不成形）/)
  assert.match(line(7), /"bare string"（标签不成形）/)
  assert.equal(line(1), '') // 好条目不占行
  assert.equal(line(8), '')
  // 报告里同样带着位置：作品键不被支持的那条不再是「不知道第几条」
  assert.deepEqual(p.issues.map((i) => [i.code, i.index]).sort(), [['bad_work_id', 3], ['duplicate_work', 4], ['no_valid_tags', 2], ['unsupported_work_id', 1]])

  // 真跑：越界的置信度写成最近的边界，不是数的当作没给；超上限的那一个没进账本
  const real = await run(root, false)
  assert.equal(real.text.split('\n').filter((l) => /第 \d+ 条/.test(l)).length, 6)
  const rows = stored(root)
  const noteOf = (tag: string) => rows.find((a) => a.subject === `tag:${tag}`)?.note ?? null
  assert.match(noteOf('over') ?? '', /;confidence=1;/)
  assert.doesNotMatch(noteOf('under') ?? 'x', /confidence=/)
  assert.equal(rows.filter((a) => a.work_id === 'doi:10.1000/x.6').length, 20)
  assert.ok(!rows.some((a) => a.subject === 'tag:t9' || a.subject === 'tag:low'))

  // 一包超过条数上限：只读前面的，并说出从第几条起没读（这里把上限调成 2 来试）
  const small = repo({ 'big.json': { tagger, items: [1, 2, 3].map((n) => ({ work_id: `doi:10.1000/z.${n}`, tags: [{ tag: 'x', confidence: 1 }] })) } })
  const configFile = join(small, 'config', 'smt.config.json')
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as { import?: Record<string, number> }
  writeFileSync(configFile, JSON.stringify({ ...config, import: { ...config.import, max_items_per_package: 2 } }))
  const over = await run(small)
  assert.equal(over.packages[0]!.works, 2)
  assert.match(over.text, /包里有 3 条，超过每包 2 条的上限：第 3 条起都没读/)
  // 负的置信度按 0 算，于是低于门槛被丢
  const neg = await run(repo({ 'neg.json': { tagger, items: [{ work_id: 'doi:10.1000/n.1', tags: [{ tag: 'Kept', confidence: 0.9 }, { tag: 'Neg', confidence: -0.3 }] }] } }))
  assert.match(neg.text, /"Neg"（置信度 0 低于门槛 0\.5）/)

  // 条目问题很多时缺省只印前 100 行并说还剩多少；--all 全印
  const bulk = repo({ 'many.json': { tagger, items: Array.from({ length: 130 }, (_, i) => ({ work_id: `isbn:${i}`, tags: [{ tag: 'x', confidence: 1 }] })) } })
  const capped = await run(bulk)
  assert.equal(capped.lines.filter((l) => /第 \d+ 条/.test(l)).length, 100)
  assert.match(capped.text, /另有 30 行没印（加 --all 全部印出）/)
  const lines: string[] = []
  await runImport({ root: bulk, dry: true, allDetails: true, now: () => new Date(AT), log: (s) => lines.push(...s.split('\n')) })
  assert.equal(lines.filter((l) => /第 \d+ 条/.test(l)).length, 130)
})

// @spec SMT-IMPORT-005
test('整包拒绝：代码后面有一句原因，缺什么、哪一篇与哪个包重叠、是位置不对还是名字不对', async () => {
  const item = { work_id: 'doi:10.1177/10870547251344731', tags: [{ tag: 'ADHD', confidence: 0.9 }] }
  const root = repo({
    'a-first.json': { tagger: { id: 'my-model', version: '1' }, items: [item] },
    'b-no-items.json': { contract: '0.6.2', tagger: { id: 'my-model', version: '1' } },
    'c-no-version.json': { tagger: { id: 'my-model' }, items: [item] },
    'd-ctrl.json': { tagger: { id: 'my-model', version: 'a\u0007b' }, items: [item] },
    'e-long-id.json': { tagger: { id: 'a'.repeat(65), version: '1' }, items: [item] },
    'f-overlap.json': { tagger: { id: 'my-model', version: '2' }, items: [{ work_id: 'doi:10.1000/other', tags: [{ tag: 'x', confidence: 1 }] }, { work_id: 'https://doi.org/10.1177/10870547251344731', tags: [{ tag: 'Sleep', confidence: 0.9 }] }] },
    'g-array.json': [1, 2],
    'h-no-tagger.json': { items: [item] },
    'i-broken.json': '{not json',
    'j name.json': { tagger: { id: 'other-model', version: '1' }, items: [item] },
    'k-upper.json': { tagger: { id: 'Upper/Model', version: '1' }, items: [item] },
    'sub/pack.json': { tagger: { id: 'sub-model', version: '1' }, items: [item] },
  })
  const r = await run(root)
  const of = (name: string) => r.packages.find((p) => p.file === `imports/${name}`)!
  const said = (name: string) => r.lines.find((l) => l.includes(`imports/${name}：`)) ?? ''
  const expectations: Array<[string, string, RegExp]> = [
    ['b-no-items.json', 'not_an_object', /缺 items，或 items 不是数组/],
    ['c-no-version.json', 'bad_tagger', /缺 tagger\.version/],
    ['d-ctrl.json', 'bad_tagger', /tagger\.version 里有控制字符/],
    ['e-long-id.json', 'bad_tagger', /tagger\.id 超过 64 个字符/],
    ['f-overlap.json', 'overlapping_package', /第 2 条（https:\/\/doi\.org\/10\.1177\/10870547251344731）.*imports\/a-first\.json/],
    ['g-array.json', 'not_an_object', /包应当是一个 JSON 对象/],
    ['h-no-tagger.json', 'bad_tagger', /缺 tagger/],
    ['i-broken.json', 'not_json', /不是合法的 JSON/],
    ['j name.json', 'bad_file_name', /文件名只能用字母、数字/],
    ['k-upper.json', 'bad_model_id', /tagger\.id 只能用小写字母、数字/],
    ['sub/pack.json', 'bad_file_name', /只能放在 imports\/ 这一层/],
  ]
  for (const [name, code, why] of expectations) {
    assert.equal(of(name).refused, code, name)
    assert.match(said(name), new RegExp(`整包拒绝（${code}）`), name)
    assert.match(said(name), why, name)
  }
  assert.equal(of('a-first.json').refused, null)
  assert.doesNotMatch(said('d-ctrl.json'), /\u0007/) // 控制字符不原样进日志
  assert.equal(await importMain(['--root', root, '--dry-run'], {}), 1)
})

// @spec SMT-IMPORT-006
test('imports/ 里扩展名不是小写 .json 的文件：当作文件名不合规的包拒绝并说明；README.md 不算包', async () => {
  const good = { tagger, items: [{ work_id: 'doi:10.1000/y.1', tags: [{ tag: 'ADHD', confidence: 0.9 }] }] }
  const root = repo({ 'pack.JSON': good, 'pack.txt': good, 'README.md': '# 说明\n', 'ok.json': good })
  const r = await run(root)
  assert.deepEqual(r.packages.map((p) => [p.file, p.refused]), [['imports/ok.json', null], ['imports/pack.JSON', 'bad_file_name'], ['imports/pack.txt', 'bad_file_name']])
  for (const name of ['pack.JSON', 'pack.txt']) assert.match(r.lines.find((l) => l.includes(`imports/${name}：`)) ?? '', /以小写的 \.json 结尾；这个文件没有被读/)
  assert.equal(await importMain(['--root', root, '--dry-run'], {}), 1)
  // 真跑同样什么都不写；拿走之后照常入库
  assert.equal((await run(root, false)).added, 0)
  assert.equal(stored(root).length, 0)
  for (const name of readdirSync(join(root, 'imports'))) if (name.startsWith('pack.')) rmSync(join(root, 'imports', name))
  assert.equal((await run(root, false)).added, 1)
})

// @spec SMT-IMPORT-007
test('包里有邮箱：试运行就整包拒绝、退出码 1；真跑一行都不写；报告里不印完整地址', async () => {
  const root = repo({ 'mail.json': { tagger: { id: 'mail-model', version: '1' }, items: [{ work_id: 'doi:10.1000/m.1', tags: [{ tag: 'contact someone@example.org', confidence: 0.9 }] }] } })
  const dry = await run(root)
  assert.equal(dry.packages[0]!.refused, 'contains_email')
  assert.match(dry.text, /整包拒绝（contains_email）.*s…@example\.org/)
  assert.ok(!dry.text.includes('someone@example.org'))
  assert.equal(await importMain(['--root', root, '--dry-run'], {}), 1)
  const real = await run(root, false)
  assert.deepEqual([real.added, real.files.length, stored(root).length], [0, 0, 0])

  // 转义写法：包的原文里没有 @（写成 \u0040），解析出来才是邮箱——同样整包拒绝，试运行就拦，真跑一行不写
  const hidden = '{"tagger":{"id":"mail-model","version":"1"},"items":[{"work_id":"doi:10.1000/m.2","tags":[{"tag":"x\\u0040evil.example.com","confidence":0.9}]}]}'
  assert.ok(!hidden.includes('@'))
  const root2 = repo({ 'hidden.json': hidden })
  const dry2 = await run(root2)
  assert.equal(dry2.packages[0]!.refused, 'contains_email')
  assert.ok(!dry2.text.includes('x@evil.example.com'))
  assert.equal(await importMain(['--root', root2, '--dry-run'], {}), 1)
  const real2 = await run(root2, false)
  assert.deepEqual([real2.added, real2.files.length, stored(root2).length], [0, 0, 0])
  // 结构闸查 imports/ 时也认得出（PR 阶段就红，不等写进账本）
  const gate = checkRepo(root2).filter((p) => /email/.test(p.what))
  assert.equal(gate.length, 1)
  assert.match(gate[0]!.where, /imports\/hidden\.json$/)
  assert.ok(!gate[0]!.what.includes('x@evil.example.com'))
  // 模型 id、版本里藏的同样拦
  const root3 = repo({ 'ver.json': '{"tagger":{"id":"mail-model","version":"a\\u0040b.example"},"items":[{"work_id":"doi:10.1000/m.3","tags":[{"tag":"ADHD","confidence":0.9}]}]}' })
  assert.equal((await run(root3)).packages[0]!.refused, 'contains_email')
})

// @spec SMT-IMPORT-008
test('作品键前缀对、值不成形的条目不收并逐条报；引擎归一后的写法照收', async () => {
  const tags = [{ tag: 'ADHD', confidence: 0.9 }]
  const root = repo({
    'keys.json': {
      tagger: { id: 'key-model', version: '1' },
      items: [
        { work_id: 'pmid:40524599x', tags },
        { work_id: 'pmid:abc', tags },
        { work_id: 'pmid:007', tags },
        { work_id: 'pmid:40524599', tags },
        { work_id: 'openalex:w4411385005', tags },
        { work_id: 'DOI:10.1177/ABC', tags },
        { work_id: 'onsite:42', tags },
      ],
    },
  })
  const r = await run(root, false)
  const p = r.packages[0]!
  assert.deepEqual(p.issues.map((i) => [i.code, i.index]), [['malformed_work_id', 0], ['malformed_work_id', 1], ['malformed_work_id', 2], ['unsupported_work_id', 6]])
  assert.match(r.lines.find((l) => l.includes('第 1 条')) ?? '', /pmid:40524599x.*pmid: 后面是不带前导零的数字/)
  assert.deepEqual(stored(root).map((a) => a.work_id).sort(), ['doi:10.1177/abc', 'openalex:W4411385005', 'pmid:40524599'])
})

// @spec SMT-IMPORT-009
test('包里的契约版本只作说明：缺了、写了不存在的版本，入库结果与写对时相同', async () => {
  const items = [{ work_id: 'doi:10.1000/c.1', tags: [{ tag: 'ADHD', confidence: 0.9 }] }]
  const outcomes: string[] = []
  for (const contract of ['0.6.15', '9.9.9', undefined]) {
    const root = repo({ 'pack.json': { ...(contract ? { contract } : {}), tagger: { id: 'contract-model', version: '1' }, items } })
    const r = await run(root, false)
    assert.equal(r.packages[0]!.refused, null)
    outcomes.push(JSON.stringify([r.added, r.packages[0]!.issues, stored(root).map((a) => [a.id, a.work_id, a.subject, a.note])]))
  }
  assert.equal(new Set(outcomes).size, 1)
  assert.match(outcomes[0]!, /^\[1,\[\],/)
})

// @spec SMT-IMPORT-004
test('逐条说明按条目在包里的先后排：收下但有标签没收的那一条，不会排到后面没收的条目之后', async () => {
  const r = await run(repo({
    'order.json': { tagger, items: [
      { work_id: 'doi:10.1000/o.1', tags: [{ tag: 'Kept', confidence: 0.9 }, { tag: 'Low', confidence: 0.2 }] },
      { work_id: 'doi:10.1000/o.2', tags: [] },
      { work_id: 'isbn:3', tags: [{ tag: 'x', confidence: 1 }] },
      { work_id: 'doi:10.1000/o.4', tags: [{ tag: 'Kept', confidence: 0.9 }, { tag: '', confidence: 0.9 }] },
    ] },
  }))
  const details = r.packages[0]!.details
  assert.deepEqual(details.map((d) => /^第 (\d+) 条/.exec(d)?.[1]), ['1', '2', '3', '4'])
  assert.match(details[0]!, /收下 1 个标签，另有 1 个没收/)
  assert.match(details[1]!, /tags 是空的（no_valid_tags）/)
  assert.match(details[2]!, /unsupported_work_id/)
  // 打印出来也是这个先后
  assert.deepEqual(r.lines.filter((l) => /第 \d+ 条/.test(l)).map((l) => /第 (\d+) 条/.exec(l)![1]), ['1', '2', '3', '4'])
})

// @spec SMT-IMPORT-004
test('配置里没写入库上限时：每包 5000 条、每篇 20 个标签；5000 条照收，5001 条说出第 5001 条起没读', () => {
  const { import: _unset, ...config } = loadConfig(repo({}))
  const rules = importRulesOf(config)
  assert.deepEqual([rules.maxItems, rules.maxTags], [5000, 20])
  const pack = (n: number) => JSON.stringify({ tagger, items: Array.from({ length: n }, (_, i) => ({ work_id: `doi:10.1000/n.${i + 1}`, tags: [{ tag: 'x', confidence: 1 }] })) })
  const check = (n: number) => checkSources(replayLedger([], (k) => k), [{ file: 'imports/big.json', rel: 'big.json', read: () => pack(n) }], rules).reports[0]!
  const full = check(5000)
  assert.deepEqual([full.refused, full.works, full.issues, full.details], [null, 5000, [], []])
  const over = check(5001)
  assert.deepEqual([over.refused, over.works, over.issues], [null, 5000, [{ code: 'too_many_items', index: null }]])
  assert.deepEqual(over.details, ['包里有 5001 条，超过每包 5000 条的上限：第 5001 条起都没读，请拆成几个文件（too_many_items）'])
})

/** 账本里一条不是贡献包写进来的模型记录（样本脚本那一类） */
const ledgerRow = (by: EvidenceAnnotation['by'], form: string, id?: string): EvidenceAnnotation => {
  const base = { work_id: 'doi:10.1000/l.1', kind: 'tag' as const, op: 'add' as const, subject: 'tag:adhd', by, payload: { kind: 'tag' as const, tag: 'ADHD' }, source: { form } }
  return { id: id ?? annotationId(base), at: '2026-11-01T00:00:00.000Z', ...base, note: null, supersedes: null }
}
const onePackage = (id: string, version = '1') =>
  [{ file: 'imports/p.json', rel: 'p.json', read: () => JSON.stringify({ tagger: { id, version }, items: [{ work_id: 'doi:10.1000/l.1', tags: [{ tag: 'ADHD', confidence: 0.9 }] }] }) }]

// @spec SMT-IMPORT-005
test('整包拒绝的先后：模型 id 的形状先判，再判是不是被别的记录用着——形状不对的 id 即使账本里有人用着，报的也是形状', () => {
  const rules = importRulesOf(loadConfig(repo({})))
  // 账本里有一条不是贡献包写的模型记录，它的 id 形状不合规矩（大写、斜杠）
  const state = replayLedger([ledgerRow({ kind: 'model', id: 'Upper/Model', tier: 'model', model_version: 'd1' }, 'sample/1')], (k) => k)
  assert.ok(state.reserved.has('Upper/Model'))
  const shape = checkSources(state, onePackage('Upper/Model'), rules).reports[0]!
  assert.equal(shape.refused, 'bad_model_id')
  assert.match(shape.reason ?? '', /tagger\.id 只能用小写字母、数字/)
  // 形状对、被用着的：才是 reserved_model_id
  const taken = replayLedger([ledgerRow({ kind: 'model', id: 'sample-model', tier: 'model', model_version: 'd1' }, 'sample/1')], (k) => k)
  assert.equal(checkSources(taken, onePackage('sample-model'), rules).reports[0]!.refused, 'reserved_model_id')
})

// @spec SMT-IMPORT-003
test('断言编号撞上账本里已有的：次数往后挪一位再算，用的是紧挨着的下一个', () => {
  const rules = importRulesOf(loadConfig(repo({})))
  const idAt = (n: number) => annotationId({
    work_id: 'doi:10.1000/l.1', kind: 'tag', op: 'add', subject: 'tag:adhd', payload: { kind: 'tag', tag: 'ADHD' },
    by: { kind: 'model', id: `bump-model@1#${n}`, tier: 'model', model_version: '1' }, source: { form: 'import/1' },
  })
  const plan = (ledger: EvidenceAnnotation[]) => {
    const state = replayLedger(ledger, (k) => k)
    const { reports, good } = checkSources(state, onePackage('bump-model'), rules)
    assert.equal(reports[0]!.refused, null)
    return planAssertions(state, good, new Date(AT)).fresh.map((a) => a.id)
  }
  assert.equal(new Set([idAt(0), idAt(1), idAt(2)]).size, 3)
  // 平常：这个位置没写过，用第 0 次的编号
  assert.deepEqual(plan([]), [idAt(0)])
  // 账本里别的记录占着第 0 次的编号（不是这个模型的贡献包写的，所以这个位置仍算没写过）⇒ 用第 1 次的
  const person = { kind: 'person' as const, id: 'gh:1', tier: 'contributor' as const }
  assert.deepEqual(plan([ledgerRow(person, 'issue/1', idAt(0))]), [idAt(1)])
  // 第 0、1 次都被占着 ⇒ 第 2 次
  assert.deepEqual(plan([ledgerRow(person, 'issue/1', idAt(0)), ledgerRow(person, 'issue/1', idAt(1))]), [idAt(2)])
})
