/**
 * 特征测试（只钉现状，不带规格标记）：冻结夹具仓 + 固定时刻 + 固定提交号 ⇒ 导出目录里每个文件的字节数与 sha256。
 * 夹具对着导出的每个分支摆：标签成立 / 待定被挑战 / 有争议 / 提出者自己撤回；研究设计带出处与不带；结果行盲复录一致、
 * 不一致、只有一人抄、没有数字、语境解析不到概念；不确定票；黑名单；词表绑定（机器的、旧的、新的）与编辑裁决的绑定（绑上、明确不绑）；
 * 独立性与偏倚评估；模型层（贡献包两版、读摘要判角色的模型、样本脚本）；只有名片的作品、名片为空的作品、没有名片的作品、
 * 用别名提交的作品、动物研究、暴露类干预；久未解决的待定；标准答案、模型参考标注、候选数字。
 * 夹具的输入故意不按导出的次序摆（别名、出处、维护者、同分片的两篇、写入先后与时刻先后）：导出里的排序删掉任何一处，快照都要红。
 * 快照在 `export-bytes.snap.json`。夹具或导出规则有意改了：确认差异后带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件。
 * 快照对不上时，临时目录留着（断言信息里有路径），可以拿两次的文件直接比。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FROZEN_DAY as DAY, FROZEN_T0 as T0, FROZEN_WORKS, buildFrozenLedger, hashTree, matchSnapshot } from './lib/test-fixtures.js'
import { maintainerLogins, runExport } from './lib/export-run.js'
import { buildExport, serializeShard, serializeSuggestions } from './lib/export-core.js'
import { serializeNeighbors } from './lib/export-neighbors.js'
import type { ExportFiles } from './lib/export-core.js'
import { loadAssertions, loadBlocklist, loadConfig, loadVocab, loadWorks, policyOf } from './lib/store.js'
import { checkRepo } from './lib/check-data.js'
import { checkExport } from './lib/check-export.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'export-bytes.snap.json')
const { WA, WC, WD, WE, WF, WG, WH } = FROZEN_WORKS
const EXPORT_AT = new Date(T0 + 40 * DAY)
const exportOnce = (root: string, out: string) => {
  delete process.env.SMT_MAINTAINERS
  delete process.env.GITHUB_REPOSITORY
  return runExport({ root, out, now: EXPORT_AT, sourceCommit: '0123456789abcdef0123456789abcdef01234567', repository: 'https://example.org/frozen' })
}

test('冻结夹具仓的导出：每个文件的字节数与 sha256 与快照相同；同一个仓导两次逐字节相同；结构闸与导出检查都通过', async () => {
  const root = await buildFrozenLedger()
  assert.deepEqual(checkRepo(root), [])
  const first = exportOnce(root, 'export/v1')
  assert.deepEqual(first.issues, [])
  assert.deepEqual(checkExport(first.outDir, root), [])
  const tree = hashTree(first.outDir)
  const second = exportOnce(root, 'export/again')
  assert.deepEqual(hashTree(second.outDir), tree, '同一个仓导两次，字节不同')
  // 夹具真的走到了这些分支（哪一条空了，夹具就守不住那一段）
  const q = first.files.queues
  const works = new Map(first.files.export.works.map((w) => [w.work_id, w]))
  assert.deepEqual([...works.keys()], [WE, WF, WG, WH, 'doi:10.1000/second', WA, WC, WD, 'pmid:31900000'].sort())
  assert.ok(q.disputed.length > 0 && q.challenged.length > 0 && q.needs_re_extraction.length > 0 && q.unlisted_values.length > 0 && q.stale_pending.length > 0, JSON.stringify(q))
  assert.ok(!q.stale_pending.some((s) => s.subject === 'tag:recent') && !q.stale_pending.some((s) => s.subject === 'tag:withdrawn'))
  const a = works.get(WA)!
  assert.deepEqual(a.tags.map((x) => `${x.tag_key}:${x.state}`), ['adhd:present', 'stimulants:disputed'])
  assert.deepEqual(a.pending.map((x) => x.subject), ['tag:sleep', 'tag:withdrawn'])
  assert.deepEqual(a.facets.design?.locators, ['Abstract-Methods', 'Methods para 2'])
  assert.deepEqual(a.rows.map((r) => `${r.row_id}:${r.decision.state}`), ['o1:accepted', 'o2:disputed', 'o3:pending', 'o4:pending'])
  assert.equal(a.unsure, 1)
  assert.deepEqual(a.aliases, ['openalex:W3001234567', 'pmid:31900000'])
  assert.equal(works.get(WC)!.card, null)
  assert.equal(works.get(WE)!.card, null)
  assert.deepEqual(first.files.bindings.map((b) => `${b.tag_key}:${b.kind}:${b.topic_id}`), ['adhd:curated:openalex:T10537', 'sleep:curated:openalex:T9', 'stimulants:curated:openalex:T2', 'twice:rejected:null'])
  assert.ok(first.files.frames.length > 0)
  assert.deepEqual(first.files.manifest.maintainers, ['admin', 'maint'])
  assert.deepEqual(first.files.suggestions.index.counts.models, { 'fixture-model': 8, 'smt-abstract-roles': 7, 'smt-sample': 2 })
  // 排序靠导出自己：同一个分片里的两篇按作品键排（写入次序相反）
  const shared = [...first.files.suggestions.shards.values()].find((rows) => rows.length > 1)
  assert.deepEqual(shared?.map((r) => r.work_id), [WH, WA])
  assert.ok(first.files.neighbors.index.counts.with_core > 0 && first.files.neighbors.index.counts.queued > 0, JSON.stringify(first.files.neighbors.index.counts))

  matchSnapshot(SNAP, 'ledger', JSON.parse(readFileSync(join(first.outDir, 'ledger.json'), 'utf8')))
  try { matchSnapshot(SNAP, 'export', tree) } catch (e) { (e as Error).message += `\n导出留在 ${first.outDir}`; throw e }
})

/** 导出的全部内容，按写出去的样子（分片按路径排好） */
const written = (f: ExportFiles): unknown => {
  const byPath = <T>(m: ReadonlyMap<string, T>, text: (v: T) => string) => Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, v]) => [path, text(v)]))
  return JSON.parse(JSON.stringify({
    manifest: f.manifest, shards: byPath(f.shards, serializeShard), frames: f.frames, bindings: f.bindings, concepts: f.concepts, queues: f.queues,
    suggestions: { index: f.suggestions.index, shards: byPath(f.suggestions.shards, serializeSuggestions) },
    neighbors: { index: f.neighbors.index, shards: byPath(f.neighbors.shards, serializeNeighbors) },
  }))
}

test('导出不看输入的先后：名片、概念、词表绑定、维护者倒着喂进去，结果一字不差；最后更新取时刻最晚的断言', async () => {
  const root = await buildFrozenLedger()
  const config = loadConfig(root)
  const vocab = loadVocab(root)
  const { assertions } = loadAssertions(root)
  delete process.env.SMT_MAINTAINERS
  const maintainers = maintainerLogins(root, undefined, process.env)
  assert.ok(maintainers.length > 1, '夹具里要有不止一个维护者')
  // 断言不能整个倒过来：buildExport 的前提是账本已按时刻排好（loadAssertions 排的），标签的显示写法取先到的那条。
  // 这里只把 WF 时刻最晚的那条（模型给的另一个标签，不影响别的裁决）挪到最前面：最后更新仍然要是它的时刻
  const newest = assertions.filter((a) => a.work_id === WF).at(-1)!
  assert.ok(assertions.filter((a) => a.work_id === WF).length > 1 && newest.by.kind === 'model')
  const build = (flip: boolean): ExportFiles => {
    const order = <T>(list: readonly T[]): T[] => (flip ? [...list].reverse() : [...list])
    return buildExport({
      assertions: flip ? [newest, ...assertions.filter((a) => a !== newest)] : assertions, works: new Map(order([...loadWorks(root)])), policy: policyOf(config),
      blocklist: loadBlocklist(root), facets: vocab.facets, concepts: order(vocab.concepts), vocabBindings: order(vocab.bindings), label: config.export.label,
      repository: 'https://example.org/frozen', maintainers: order(maintainers), generated_at: EXPORT_AT.toISOString(), source_commit: null, stale_days: config.queue.stale_days,
    })
  }
  const straight = build(false)
  assert.equal(straight.export.works.find((w) => w.work_id === WF)!.updated_at, newest.at)
  assert.deepEqual(written(build(true)), written(straight))
})
