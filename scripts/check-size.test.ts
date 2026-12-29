/** 导出的体积预算：过了警告线列出各部分、照常发布；总量过了上限才算问题。文件大小由测试给，不真写几百兆 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runExport } from './lib/export-run.js'
import { makeTempRepo } from './lib/test-fixtures.js'
import { checkExportSize } from './lib/check-size.js'
import { REPO_ROOT, loadConfig } from './lib/store.js'
import { main as checkMain } from './check.js'

const MB = 1024 * 1024
const BUDGET = loadConfig(REPO_ROOT).export.budget!

/** 一份假导出：文件名 → 假装它有多大 */
function withExport<T>(sizes: Record<string, number>, run: (dir: string, sizeOf: (file: string) => number) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'smt-size-'))
  try {
    for (const name of Object.keys(sizes)) { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), '') }
    return run(dir, (file) => Object.entries(sizes).find(([name]) => join(dir, name) === file)![1])
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
/** `n` 个 0.9 MB 的分片，凑总量用，单个都不过线 */
const shards = (n: number): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`works/${i}.jsonl`, 0.9 * MB]))

// @spec SMT-EXPORT-016
test('体积预算：线以内不出声；平均、单个文件、总量过线各给一条警告；总量过上限才是问题', () => {
  const small = withExport({ 'manifest.json': 1000, 'works/00.jsonl': 2000 }, (d, s) => checkExportSize(d, 3, BUDGET, s))
  assert.deepEqual([small.warnings, small.problems], [[], []])
  // 篇数不够时平均值不作数
  const heavy = { 'works/00.jsonl': 0.9 * MB, 'works/01.jsonl': 0.9 * MB, 'neighbors/00.jsonl': 0.9 * MB, 'neighbors/01.jsonl': 0.9 * MB, 'neighbors/02.jsonl': 0.9 * MB, 'queues.json': 0.9 * MB }
  assert.deepEqual(withExport(heavy, (d, s) => checkExportSize(d, 499, BUDGET, s)).warnings, [])
  const avg = withExport(heavy, (d, s) => checkExportSize(d, 500, BUDGET, s))
  assert.deepEqual(avg.warnings, ['平均每篇 11.1 KB，超过 10 KB（500 篇）'])
  assert.deepEqual(avg.parts.map((p) => p.name), ['neighbors', 'works', 'queues.json'])
  assert.deepEqual(withExport({ 'quality.json': 1.5 * MB }, (d, s) => checkExportSize(d, 1, BUDGET, s)).warnings, ['quality.json 有 1.5 MB，超过单个文件的 1 MB'])
  const big = withExport(shards(230), (d, s) => checkExportSize(d, 1, BUDGET, s))
  assert.deepEqual([big.warnings, big.problems], [['总量 207.0 MB，超过 200 MB（超过 800 MB 就不发布了）'], []])
  const over = withExport(shards(900), (d, s) => checkExportSize(d, 1, BUDGET, s))
  assert.deepEqual(over.problems, [{ where: 'export', what: 'total size 810.0 MB exceeds the limit 800 MB', rule: 'export.size' }])
})

// @spec SMT-EXPORT-016
test('检查命令：过了警告线印出各部分、照常通过；过了总量上限以 1 退出', async () => {
  const root = makeTempRepo()
  const config = join(root, 'config', 'smt.config.json')
  const said: string[] = []
  const { log, error } = console
  const actions = process.env.GITHUB_ACTIONS
  delete process.env.GITHUB_ACTIONS
  try {
    runExport({ root, out: 'export/v1' })
    const run = async (budget: object): Promise<[number, string]> => {
      const c = JSON.parse(readFileSync(config, 'utf8'))
      writeFileSync(config, JSON.stringify({ ...c, export: { ...c.export, budget: { ...BUDGET, ...budget } } }))
      said.length = 0
      return [await checkMain(['--root', root, '--export', 'export/v1']), said.join('\n')]
    }
    console.log = console.error = (...a: unknown[]) => { said.push(a.join(' ')) }
    const quiet = await run({})
    const warned = await run({ warn_total_mb: 0 })
    const failed = await run({ fail_total_mb: 0 })
    // 清单里没写篇数：平均值算不了，总量照查
    const manifest = join(root, 'export', 'v1', 'manifest.json')
    const { counts, ...rest } = JSON.parse(readFileSync(manifest, 'utf8'))
    writeFileSync(manifest, JSON.stringify({ ...rest, counts: { ...counts, works: null } }))
    const uncounted = await run({ fail_total_mb: 0 })
    writeFileSync(manifest, JSON.stringify({ ...rest, counts }))
    process.env.GITHUB_ACTIONS = 'true'
    const annotated = await run({ warn_total_mb: 0 })
    Object.assign(console, { log, error })
    assert.equal(quiet[0], 0, quiet[1])
    assert.doesNotMatch(quiet[1], /导出体积|各部分/)
    assert.equal(warned[0], 0, warned[1])
    assert.match(warned[1], /导出体积：总量 [\s\S]*各部分：.*manifest\.json/)
    assert.equal(failed[0], 1)
    assert.match(failed[1], /各部分：[\s\S]*exceeds the limit 0 MB/)
    assert.match(uncounted[1], /exceeds the limit 0 MB/)
    assert.match(annotated[1], /^::warning title=导出体积::总量 /m)
  } finally {
    Object.assign(console, { log, error })
    if (actions === undefined) delete process.env.GITHUB_ACTIONS
    else process.env.GITHUB_ACTIONS = actions
    rmSync(root, { recursive: true, force: true })
  }
})
