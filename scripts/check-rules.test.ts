/**
 * 结构闸的规则表：每条规则有编号，报出的问题带着它；加一条规则就是在表里登记一行。
 * 每条已登记的规则在冻结夹具仓上各坏一处，按编号断言它报了；再登记一条新规则，核对它的问题排在哪。
 * 问题清单的文字与先后另由特征测试（check-problems.test.ts）逐字钉着，这里只看编号。
 */
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { before, test } from 'node:test'
import { FROZEN_DAY, FROZEN_T0, FROZEN_WORKS, buildFrozenLedger } from './lib/test-fixtures.js'
import { sha256, workShard } from './lib/store.js'
import { runExport } from './lib/export-run.js'
import { DATA_RULES, MAX_FILE_BYTES, checkRepo } from './lib/check-data.js'
import type { FileRule } from './lib/check-data.js'
import { EXPORT_RULES, checkExport } from './lib/check-export.js'
import { checkAppendOnly } from './lib/check-append-only.js'
import { main as checkMain } from './check.js'

const { WA } = FROZEN_WORKS
const EX = 'export/v1'
const LEDGER = 'data/assertions/2026/03.jsonl'
let base = ''
before(async () => {
  base = await buildFrozenLedger()
  delete process.env.SMT_MAINTAINERS
  delete process.env.GITHUB_REPOSITORY
  runExport({ root: base, out: EX, now: new Date(FROZEN_T0 + 40 * FROZEN_DAY), sourceCommit: '0123456789abcdef0123456789abcdef01234567', repository: 'https://example.org/frozen' })
})
const copy = (): string => { const root = mkdtempSync(join(tmpdir(), 'smt-rules-')); cpSync(base, root, { recursive: true }); return root }
const read = (root: string, rel: string) => readFileSync(join(root, rel), 'utf8')
const write = (root: string, rel: string, text: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text) }
const add = (root: string, rel: string, ...rows: unknown[]) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  appendFileSync(join(root, rel), rows.map((r) => `${typeof r === 'string' ? r : JSON.stringify(r)}\n`).join(''))
}
const firstLine = (root: string, rel: string) => JSON.parse(read(root, rel).split('\n')[0]!) as Record<string, any>
const rulesOf = (problems: Array<{ rule?: string }>): string[] => [...new Set(problems.map((p) => String(p.rule)))]

/** 每条数据规则：坏一处的办法 */
const DATA_BREAKS: Record<string, (root: string) => void> = {
  'vocab.facets': (r) => write(r, 'vocab/facets.json', read(r, 'vocab/facets.json').replace('"rct"', '"rct2"')),
  'vocab.concepts': (r) => add(r, 'vocab/concepts/outcome.jsonl', firstLine(r, 'vocab/concepts/outcome.jsonl')),
  'vocab.tags': (r) => write(r, 'vocab/tags.json', read(r, 'vocab/tags.json').replace('"label": "', '"label": "x')),
  candidates: (r) => write(r, 'data/model-candidates/smt-abstract-effects-m1.json', '{oops'),
  'file.size': (r) => { write(r, 'data/big.bin', ''); truncateSync(join(r, 'data', 'big.bin'), MAX_FILE_BYTES) },
  'file.email': (r) => add(r, 'data/REDACTIONS.md', '- contact someone@example.org'),
  'ledger.file-name': (r) => write(r, 'data/assertions/2026/extra.jsonl', ''),
  'jsonl.parse': (r) => add(r, 'vocab/bindings.jsonl', '{oops'),
  'ledger.assertion': (r) => add(r, LEDGER, { ...firstLine(r, LEDGER), id: 'A_1' }),
  'ledger.duplicate-id': (r) => add(r, 'data/assertions/2026/04.jsonl', firstLine(r, LEDGER)),
  'actors.row': (r) => add(r, 'data/actors.jsonl', { login: 'nobody' }),
  'gold.row': (r) => add(r, 'data/gold/gold.jsonl', { work_id: 'isbn:1', tags: [], by: 'gh:9', at: '2026-03-02T00:00:00Z' }),
  'model-reference.row': (r) => add(r, 'data/model-reference/reader.jsonl', { work_id: 'isbn:1', tags: [], by: 'model:reader', at: '2026-03-02T00:00:00Z' }),
  'works.row': (r) => add(r, `data/works/${workShard(WA)}.jsonl`, { ...firstLine(r, `data/works/${workShard(WA)}.jsonl`), work_id: 'pmid:0123' }),
}

/** 每条导出规则：坏一处的办法（`export.manifest` 是清单不在时的那一条，不在表里——没有清单，别的规则都无从查起） */
const EXPORT_BREAKS: Record<string, (root: string) => void> = {
  'export.shards': (r) => add(r, `${EX}/works/${workShard(WA)}.jsonl`, ''),
  // 作品行不成形，清单里这一片的字节数、校验码、行数都改成对得上的：只剩引擎读回在报
  'export.readback': (r) => {
    const path = `works/${workShard(FROZEN_WORKS.WE)}.jsonl`
    write(r, `${EX}/${path}`, '{"work_id":7}\n')
    const bytes = readFileSync(join(r, EX, path))
    const manifest = JSON.parse(read(r, `${EX}/manifest.json`)) as { shards: Array<{ path: string; bytes: number; sha256: string; works: number }> }
    Object.assign(manifest.shards.find((x) => x.path === path)!, { bytes: bytes.length, sha256: sha256(bytes), works: 1 })
    write(r, `${EX}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
  },
  'export.extras': (r) => rmSync(join(r, `${EX}/frames.json`)),
  'export.suggestions': (r) => write(r, `${EX}/suggestions/zz.jsonl`, ''),
  'export.neighbors': (r) => write(r, `${EX}/neighbors/zz.jsonl`, ''),
  'export.candidates': (r) => rmSync(join(r, `${EX}/candidates.json`)),
  'export.email': (r) => add(r, `${EX}/queues.json`, 'someone@example.org'),
}

const dataRuleIds = (): string[] => [...DATA_RULES.repo.map((r) => r.id), ...DATA_RULES.files.flatMap((r) => ('rows' in r ? r.rows.map((x) => x.id) : [r.id]))]

// @spec SMT-HYGIENE-020
test('结构闸的规则表：编号互不重复；每条规则各坏一处，报出的问题带着它自己的编号', () => {
  const ids = [...dataRuleIds(), ...EXPORT_RULES.map((r) => r.id)]
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], '规则编号重复')
  // 表里登记了、这里却没有写怎么坏一处的规则：失败（加规则时连同它的测试一起加）
  assert.deepEqual(dataRuleIds().sort(), Object.keys(DATA_BREAKS).sort())
  assert.deepEqual(EXPORT_RULES.map((r) => r.id).sort(), Object.keys(EXPORT_BREAKS).sort())
  for (const [id, breakIt] of Object.entries(DATA_BREAKS)) {
    const root = copy()
    breakIt(root)
    assert.deepEqual(rulesOf(checkRepo(root)), [id], `只坏了 ${id} 这一处`)
    rmSync(root, { recursive: true, force: true })
  }
  for (const [id, breakIt] of Object.entries(EXPORT_BREAKS)) {
    const root = copy()
    breakIt(root)
    assert.deepEqual(rulesOf(checkExport(join(root, EX), root)), [id], `只坏了 ${id} 这一处`)
    rmSync(root, { recursive: true, force: true })
  }
  // 两条有自己编号、却不在表里的：清单不在（别的都无从查起）；导出之后账本又多了一条模型建议（旁路文件规则里与账本对账的那一步）
  const root = copy()
  const sampled = read(root, LEDGER).split('\n').find((l) => l.includes('"sample/1"'))!
  add(root, 'data/assertions/2026/04.jsonl', { ...JSON.parse(sampled), id: 'a_00000000000000000009', work_id: FROZEN_WORKS.WB, at: '2026-04-20T00:00:00.000Z' })
  assert.deepEqual(rulesOf(checkExport(join(root, EX), root)), ['export.suggestions-ledger'])
  rmSync(join(root, EX, 'manifest.json'))
  assert.deepEqual(rulesOf(checkExport(join(root, EX), root)), ['export.manifest'])
  rmSync(root, { recursive: true, force: true })
})

// @spec SMT-HYGIENE-020
test('结构闸加一条规则：登记一行就生效，问题带着新编号，排在同一个文件里先登记的规则之后、下一个文件之前', () => {
  const root = copy()
  add(root, 'data/REDACTIONS.md', '- TODO someone@example.org')
  add(root, 'data/actors.jsonl', { login: 'nobody' })
  const noTodo: FileRule = {
    id: 'test.no-todo',
    applies: (file) => file.rel.endsWith('.md'),
    check: (file) => (file.content.includes('TODO') ? [{ where: file.rel, what: 'TODO left in a record' }] : []),
  }
  const problems = checkRepo(root, { repo: DATA_RULES.repo, files: [...DATA_RULES.files, noTodo] })
  assert.deepEqual(problems.map((p) => [p.rule, p.where]), [
    ['file.email', 'data/REDACTIONS.md'],
    ['test.no-todo', 'data/REDACTIONS.md'],
    ['actors.row', 'data/actors.jsonl:4'],
  ])
  // 不登记就不跑；登记的表不动原来的那张
  assert.deepEqual(checkRepo(root).map((p) => p.rule), ['file.email', 'actors.row'])
  rmSync(root, { recursive: true, force: true })
})

// @spec SMT-HYGIENE-020
test('结构闸打印的问题清单不带规则编号：一行一个「位置: 文字」', async () => {
  const root = copy()
  add(root, 'data/actors.jsonl', { login: 'nobody' })
  const lines: string[] = []
  const error = console.error
  console.error = (...args: unknown[]) => { lines.push(args.join(' ')) }
  try { assert.equal(await checkMain(['--root', root]), 1) } finally { console.error = error }
  assert.deepEqual(lines, ['❌ 1 个问题：', '  - data/actors.jsonl:4: actor id must look like gh:<digits>: (no value given)'])
  // 只追加闸整道算一条规则
  assert.deepEqual(rulesOf(checkAppendOnly(root, 'no-such-ref', () => null).problems), ['append-only'])
  rmSync(root, { recursive: true, force: true })
})

// @spec SMT-HYGIENE-020
test('结构闸逐行的规则组：一行走完组里每条规则再走下一行，组内按登记顺序', () => {
  const root = copy()
  const lines = read(root, LEDGER).split('\n').filter((l) => l !== '').length
  const bad = { ...firstLine(root, LEDGER), id: 'a_00000000000000000077', by: { kind: 'person', id: 'gh:1', tier: 'wizard' } }
  // 三行才分得开两种走法：按行走是「2 的两条、3 的两条」，按规则走会是「三条断言、再两条重复」
  add(root, LEDGER, bad, bad, bad)
  assert.deepEqual(checkRepo(root).map((p) => [p.rule, p.where]), [
    ['ledger.assertion', `${LEDGER}:${lines + 1}`],
    ['ledger.assertion', `${LEDGER}:${lines + 2}`],
    ['ledger.duplicate-id', `${LEDGER}:${lines + 2}`],
    ['ledger.assertion', `${LEDGER}:${lines + 3}`],
    ['ledger.duplicate-id', `${LEDGER}:${lines + 3}`],
  ])
  rmSync(root, { recursive: true, force: true })
})

// @spec SMT-HYGIENE-020
test('导出检查的旁路分片：索引列的路径不成形（指到别的目录里一个确实在的文件），当作片不在，不去读它', () => {
  for (const [kind, noun] of [['suggestions', 'suggestion shard'], ['neighbors', 'neighbor shard']] as const) {
    for (const elsewhere of [`works/${workShard(WA)}.jsonl`, '../v1/manifest.json', `${kind}/${workShard(WA).toUpperCase()}X.jsonl`]) {
      const root = copy()
      const listed = `${kind}/${workShard(WA)}.jsonl`
      if (elsewhere.startsWith(`${kind}/`)) write(root, `${EX}/${elsewhere}`, read(root, `${EX}/${listed}`))
      assert.ok(readFileSync(join(root, EX, elsewhere)).length > 0, `${elsewhere} 得是个确实在的文件`)
      const index = JSON.parse(read(root, `${EX}/${kind}.json`)) as { shards: Array<{ path: string }> }
      index.shards.find((s) => s.path === listed)!.path = elsewhere
      write(root, `${EX}/${kind}.json`, `${JSON.stringify(index, null, 2)}\n`)
      const problems = checkExport(join(root, EX)).filter((p) => p.where.split(':')[0] === elsewhere && !/not listed/.test(p.what))
      assert.deepEqual(problems.map((p) => [p.rule, p.where, p.what]), [[`export.${kind}`, elsewhere, `${noun} listed in ${kind}.json is missing`]])
      rmSync(root, { recursive: true, force: true })
    }
  }
})

test('导出检查与账本对账：黑名单里的模型写的建议不算在账本的条数里', () => {
  const root = copy()
  const sample = JSON.parse(read(root, LEDGER).split('\n').find((l) => l.includes('"sample/1"'))!) as Record<string, any>
  add(root, 'data/assertions/2026/04.jsonl', { ...sample, id: 'a_00000000000000000088', work_id: FROZEN_WORKS.WB, at: '2026-04-20T00:00:00.000Z', by: { ...sample.by, id: 'smt-blocked' } })
  const ledgerRule = () => checkExport(join(root, EX), root).filter((p) => p.rule === 'export.suggestions-ledger').length
  assert.equal(ledgerRule(), 1)   // 没进黑名单：账本比导出多一条
  write(root, 'config/blocklist.json', `${JSON.stringify({ blocked: ['smt-blocked'] })}\n`)
  assert.equal(ledgerRule(), 0)
  rmSync(root, { recursive: true, force: true })
})

test('只追加闸：一个文件里改了六行，只报前五行', () => {
  const root = copy()
  const before = readFileSync(join(root, LEDGER))
  const old = before.toString('utf8').split('\n').filter((l) => l !== '')
  assert.ok(old.length >= 6)
  write(root, LEDGER, old.map((l, i) => (i < 6 ? l.replace(/\}$/, ' }') : l)).join('\n') + '\n')
  const git = (args: string[]): Buffer | null => {
    if (args[0] === 'rev-parse') return Buffer.from('base')
    if (args[0] === 'ls-tree') return Buffer.from(`${LEDGER}\0`)
    if (args[0] === 'show' && args[1] === `base:${LEDGER}`) return before
    return args[0] === 'show' ? readFileSync(join(root, 'data', 'REDACTIONS.md')) : null
  }
  const result = checkAppendOnly(root, 'base', git)
  assert.deepEqual(result.problems.map((p) => [p.rule, p.where]), [1, 2, 3, 4, 5].map((n) => ['append-only', `${LEDGER}:${n}`]))
  rmSync(root, { recursive: true, force: true })
})

// @spec SMT-EXPORT-014
test('导出检查：清单不被接受时只报清单，不连带报候选；配套文件缺了、坏了点名报，检查照常跑完', () => {
  const problemsWith = (breakIt: (root: string) => void): Array<[string, string]> => {
    const root = copy()
    try { breakIt(root); return checkExport(join(root, EX), root).map((p) => [p.where, p.rule!]) } finally { rmSync(root, { recursive: true, force: true }) }
  }
  const refused = problemsWith((r) => {
    write(r, `${EX}/manifest.json`, read(r, `${EX}/manifest.json`).replace(/"contract": "[^"]+"/, '"contract": "99.0.0"'))
  })
  assert.ok(refused.length > 0 && refused.every(([, rule]) => rule === 'export.readback'), JSON.stringify(refused))
  for (const name of ['bindings.json', 'concepts.json', 'frames.json']) {
    assert.deepEqual(problemsWith((r) => rmSync(join(r, EX, name))), [[name, 'export.extras']])
    assert.deepEqual(problemsWith((r) => write(r, `${EX}/${name}`, '{oops')), [[name, 'export.extras']])
  }
  // 是 JSON、形状撑不住往下核对的：同样点名报，不抛错
  for (const bad of ['{oops', 'null', '[]', '{"shards":[null]}', '{"shards":null}', '{"shards":{}}']) {
    assert.deepEqual(problemsWith((r) => write(r, `${EX}/manifest.json`, bad)), [['manifest.json', 'export.manifest']], bad)
    for (const kind of ['suggestions', 'neighbors']) assert.deepEqual(problemsWith((r) => write(r, `${EX}/${kind}.json`, bad)), [[`${kind}.json`, `export.${kind}`]], `${kind} ${bad}`)
  }
  assert.ok(problemsWith((r) => write(r, `${EX}/manifest.json`, read(r, `${EX}/manifest.json`).replace(/"path": "[^"]+"/, '"path": ""'))).some(([, rule]) => rule === 'export.shards'))
  assert.deepEqual(problemsWith((r) => write(r, `${EX}/concepts.json`, '{}')), [['concepts.json', 'export.extras']])
  // 候选文件自己也不在：两个都报
  assert.deepEqual(problemsWith((r) => { rmSync(join(r, `${EX}/concepts.json`)); rmSync(join(r, `${EX}/candidates.json`)) }), [['concepts.json', 'export.extras'], ['candidates.json', 'export.candidates']])
})
