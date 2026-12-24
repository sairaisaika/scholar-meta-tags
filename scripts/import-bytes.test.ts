/**
 * 特征测试（只钉现状，不带规格标记）：固定的贡献包 + 固定的时钟 ⇒ 写进账本的每一行（编号、时刻、note）逐字相同；
 * 重跑一行不写；回答变了整组重写、同一个标签第二次写时编号不重；八种整包拒绝各一例（代码、原因、日志、什么都没写）。
 * 快照在 `import-bytes.snap.json`；有意改了就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件，并在提交里说明。
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_STUDY_DESIGNS } from 'scholar-meta'
import { FROZEN_T0 as T0, card, fakeOpenAlex, hashTree, makeFrozenRepo, matchSnapshot } from './lib/test-fixtures.js'
import { annotationId, appendAssertions, appendWork, ledgerOf, loadAssertions } from './lib/store.js'
import { runImport } from './import.js'
import { TAGGER_ID } from './lib/tagger.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'import-bytes.snap.json')
const W1 = 'doi:10.1000/one'
const W2 = 'pmid:31900000'
const put = (root: string, rel: string, value: unknown) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), typeof value === 'string' ? value : `${JSON.stringify(value)}\n`) }
const pkg = (version: string, items: unknown[], id = 'fixture-model') => ({ tagger: { id, version }, items })
const t = (tag: string, confidence: number | null = 0.9) => ({ tag, confidence })
const ledgerText = (root: string) => { try { return readFileSync(join(root, 'data', 'assertions', '2026', '03.jsonl'), 'utf8') } catch { return '' } }
const run = async (root: string, at: number, opts: { dry?: boolean; cards?: number } = {}) => {
  const logs: string[] = []
  const r = await runImport({ root, now: () => new Date(at), log: (s) => logs.push(s), ...opts, ...(opts.cards ? { openalex: fakeOpenAlex('found') } : {}) })
  return { ...r, logs }
}

test('入库：固定的包与时钟 ⇒ 账本逐行相同；重跑不写；回答变了整组重写；换版本而回答没变不写', async () => {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  put(root, 'imports/fixture-model.json', pkg('v1', [
    { work_id: W1, tags: [t('ADHD'), t('Sleep quality', 0.75), t('No Confidence', null), t('Too low', 0.2), t('adhd', 0.6)] },
    { work_id: 'https://doi.org/10.1000/TWO', tags: [t('Methylphenidate', 1)] },
    { work_id: W2, tags: [t('E'), t('D'), t('C'), t('B'), t('A')] },
  ]))
  const first = await run(root, T0)
  const afterFirst = ledgerText(root)
  matchSnapshot(SNAP, 'first_run', { packages: first.packages, added: first.added, cards: first.cards, files: first.files.map((f) => f.slice(root.length + 1)), logs: first.logs, ledger: afterFirst.split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown) })
  // 时刻从给的时钟起每行加一毫秒
  const ats = afterFirst.split('\n').filter(Boolean).map((l) => Date.parse((JSON.parse(l) as { at: string }).at))
  assert.deepEqual(ats, ats.map((_, i) => T0 + i))

  // 重跑（晚一天）：一行不写
  const again = await run(root, T0 + 86_400_000)
  assert.equal(again.added, 0)
  assert.deepEqual(again.files, [])
  assert.equal(ledgerText(root), afterFirst)
  matchSnapshot(SNAP, 'rerun_logs', again.logs)

  // 换版本：W1 的回答没变（不写），W2 的回答变了（整组重写）；再改回从前的回答（同一版本下同一个标签第二次写，编号不重）
  put(root, 'imports/fixture-model.json', pkg('v2', [
    { work_id: W1, tags: [t('ADHD'), t('Sleep quality', 0.75), t('No Confidence', null)] },
    { work_id: W2, tags: [t('E'), t('D')] },
  ]))
  const third = await run(root, T0 - 5_000)
  put(root, 'imports/fixture-model.json', pkg('v1', [{ work_id: W2, tags: [t('E'), t('D'), t('C'), t('B'), t('A')] }]))
  const fourth = await run(root, T0 - 5_000)
  // 给的时钟比账本里最后一条早：时刻仍然排在账本里每一条之后；写进哪个月片却是按给的时钟定的（现状：这里落在二月那一片）
  const everything = loadAssertions(root).assertions
  const added = everything.slice(ats.length)
  assert.equal(added.length, 6)
  assert.ok(added.every((a) => Date.parse(a.at) > ats[ats.length - 1]!))
  assert.equal(ledgerText(root), afterFirst)
  matchSnapshot(SNAP, 'later_runs', { third: { added: third.added, files: third.files.map((f) => f.slice(root.length + 1)), logs: third.logs }, fourth: { added: fourth.added, files: fourth.files.map((f) => f.slice(root.length + 1)), logs: fourth.logs }, ledger: added })
  assert.equal(new Set(everything.map((a) => a.id)).size, everything.length)
  matchSnapshot(SNAP, 'ledger_digest', ledgerOf(root))
})

test('入库：--dry-run 只算不写；--cards 给没有名片的作品补名片（最多 n 篇）', async () => {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  put(root, 'imports/fixture-model.json', pkg('v1', [{ work_id: W1, tags: [t('ADHD')] }, { work_id: W2, tags: [t('ADHD')] }, { work_id: 'pmid:5', tags: [t('ADHD')] }]))
  const before = hashTree(join(root, 'data'))
  const dry = await run(root, T0, { dry: true })
  assert.deepEqual(hashTree(join(root, 'data')), before)
  const real = await run(root, T0, { cards: 2 })
  matchSnapshot(SNAP, 'dry_and_cards', { dry: { added: dry.added, files: dry.files, logs: dry.logs }, real: { added: real.added, cards: real.cards, files: real.files.map((f) => f.slice(root.length + 1)), logs: real.logs }, data: hashTree(join(root, 'data')) })
})

test('八种整包拒绝各一例：代码、原因、日志都钉住；有一个包被拒，这次什么都不写', async () => {
  const cases: Array<{ name: string; setup: (root: string) => void }> = [
    { name: 'bad_file_name：放在子目录里', setup: (root) => put(root, 'imports/sub/a.json', pkg('v1', [{ work_id: W1, tags: [t('ADHD')] }])) },
    { name: 'bad_file_name：扩展名不是小写 .json', setup: (root) => put(root, 'imports/a.JSON', pkg('v1', [])) },
    { name: 'bad_file_name：名字里有不允许的字符', setup: (root) => put(root, 'imports/a b.json', pkg('v1', [])) },
    { name: 'contains_email：原文里有', setup: (root) => put(root, 'imports/a.json', pkg('v1', [{ work_id: W1, tags: [t('someone@example.org')] }])) },
    { name: 'contains_email：用转义写的', setup: (root) => put(root, 'imports/a.json', '{"tagger":{"id":"fixture-model","version":"v1"},"items":[{"work_id":"doi:10.1000/one","tags":[{"tag":"someone\\u0040example.org"}]}]}\n') },
    { name: 'not_json', setup: (root) => put(root, 'imports/a.json', '{oops') },
    { name: 'not_an_object：是数组', setup: (root) => put(root, 'imports/a.json', []) },
    { name: 'not_an_object：没有 items', setup: (root) => put(root, 'imports/a.json', { tagger: { id: 'fixture-model', version: 'v1' } }) },
    { name: 'bad_tagger：没有 tagger', setup: (root) => put(root, 'imports/a.json', { items: [] }) },
    { name: 'bad_tagger：没有 id', setup: (root) => put(root, 'imports/a.json', { tagger: { version: 'v1' }, items: [] }) },
    { name: 'bad_tagger：id 太长', setup: (root) => put(root, 'imports/a.json', pkg('v1', [], 'x'.repeat(65))) },
    { name: 'bad_tagger：id 里有不允许的字符', setup: (root) => put(root, 'imports/a.json', pkg('v1', [], 'a b')) },
    { name: 'bad_tagger：没有 version', setup: (root) => put(root, 'imports/a.json', { tagger: { id: 'fixture-model' }, items: [] }) },
    { name: 'bad_tagger：version 太长', setup: (root) => put(root, 'imports/a.json', pkg('v'.repeat(65), [])) },
    { name: 'bad_tagger：version 里有控制字符', setup: (root) => put(root, 'imports/a.json', pkg('v1\u0007x', [])) },
    { name: 'bad_model_id', setup: (root) => put(root, 'imports/a.json', pkg('v1', [], 'Fixture:Model')) },
    { name: 'reserved_model_id：被不是贡献包的记录用着', setup: (root) => {
      const base = { work_id: W1, kind: 'tag' as const, op: 'add' as const, subject: 'tag:adhd', by: { kind: 'model' as const, id: 'fixture-model', tier: 'model' as const, model_version: 'd1' }, payload: { kind: 'tag' as const, tag: 'ADHD' }, source: { form: 'sample/1' } }
      appendAssertions([{ id: annotationId(base), at: new Date(T0 - 1000).toISOString(), ...base, note: null, supersedes: null }], new Date(T0), root)
      put(root, 'imports/a.json', pkg('v1', [{ work_id: W1, tags: [t('ADHD')] }]))
    } },
    { name: 'reserved_model_id：冒用本仓打标签器的 id', setup: (root) => put(root, 'imports/a.json', pkg('v1', [{ work_id: W1, tags: [t('ADHD')] }], TAGGER_ID)) },
    { name: 'overlapping_package：同一个模型的两个包回答同一篇（后一个用别名）', setup: (root) => {
      appendWork({ work_id: W1, aliases: ['openalex:W1000000001'], card: { ...card, abstract: null }, snapshot_at: '2026-02-01T00:00:00.000Z', snapshot_source: 'openalex' }, root)
      put(root, 'imports/a.json', pkg('v1', [{ work_id: W1, tags: [t('ADHD')] }]))
      put(root, 'imports/b.json', pkg('v2', [{ work_id: 'pmid:7', tags: [t('ADHD')] }, { work_id: 'openalex:W1000000001', tags: [t('Sleep')] }]))
    } },
  ]
  const out: Record<string, unknown> = {}
  const seen = new Set<string>()
  for (const c of cases) {
    const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
    c.setup(root)
    // 旁边再放一个好包：有包被拒时它也不写
    put(root, 'imports/zz-good.json', pkg('v1', [{ work_id: W2, tags: [t('ADHD')] }], 'good-model'))
    const before = hashTree(join(root, 'data'))
    const r = await run(root, T0)
    const refused = r.packages.filter((p) => p.refused)
    assert.equal(refused.length, 1, c.name)
    assert.equal(refused[0]!.refused, c.name.split('：')[0], c.name)
    seen.add(refused[0]!.refused!)
    assert.equal(r.added, 0, c.name)
    assert.deepEqual(r.files, [], c.name)
    assert.deepEqual(hashTree(join(root, 'data')), before, `${c.name}：有包被拒却写了东西`)
    out[c.name] = { packages: r.packages, logs: r.logs }
  }
  assert.deepEqual([...seen].sort(), ['bad_file_name', 'bad_model_id', 'bad_tagger', 'contains_email', 'not_an_object', 'not_json', 'overlapping_package', 'reserved_model_id'])
  matchSnapshot(SNAP, 'refusals', out)
})

test('没有包、只有 README：如实说没有包，什么都不写', async () => {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  put(root, 'imports/README.md', '# imports\n')
  const r = await run(root, T0)
  assert.deepEqual({ packages: r.packages, added: r.added, files: r.files, logs: r.logs }, { packages: [], added: 0, files: [], logs: ['imports/ 里没有贡献包'] })
})
