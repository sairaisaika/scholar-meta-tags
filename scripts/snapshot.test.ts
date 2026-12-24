/**
 * 快照比对工具自己的测试（scripts/lib/test-fixtures.ts 的 matchSnapshot）：没人用的名字要报出来；
 * 只跑一部分测试时重拍，不能把没跑到的快照删掉。每种情形起一个子进程跑一份临时测试文件——收尾的动作发生在进程退出时。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const fixtures = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'lib', 'test-fixtures.ts')).href

/** 临时目录里放一份有两条测试（各比一个名字）的测试文件与一份快照；回跑它的函数与读快照的函数 */
function sandbox(stored: Record<string, unknown>, values: { one: unknown; two: unknown } = { one: 1, two: 2 }) {
  const dir = mkdtempSync(join(tmpdir(), 'smt-snap-'))
  const snap = join(dir, 'case.snap.json')
  writeFileSync(snap, `${JSON.stringify(stored, null, 1)}\n`)
  writeFileSync(join(dir, 'case.test.ts'), [
    'import { test } from \'node:test\'',
    `import { matchSnapshot } from ${JSON.stringify(fixtures)}`,
    `const SNAP = ${JSON.stringify(snap)}`,
    `test('first', () => { matchSnapshot(SNAP, 'one', ${JSON.stringify(values.one)}) })`,
    `test('second', () => { matchSnapshot(SNAP, 'two', ${JSON.stringify(values.two)}) })`,
  ].join('\n'))
  const run = (args: string[] = [], update = false) => {
    const env: NodeJS.ProcessEnv = { ...process.env, SMT_UPDATE_SNAPSHOTS: update ? '1' : '' }
    // 子进程是另一趟测试，不是本趟的一个子测试
    delete env.NODE_TEST_CONTEXT
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...args, join(dir, 'case.test.ts')], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8', env })
    return { status: r.status, output: `${r.stdout}${r.stderr}` }
  }
  return { run, read: () => JSON.parse(readFileSync(snap, 'utf8')) as Record<string, unknown> }
}

test('快照比对：全都对得上 ⇒ 通过；快照里有没人用的名字 ⇒ 失败并点名；只跑一部分时不报', () => {
  const clean = sandbox({ one: 1, two: 2 })
  assert.equal(clean.run().status, 0)
  const stale = sandbox({ one: 1, two: 2, gone: 3 })
  const full = stale.run()
  assert.equal(full.status, 1)
  assert.match(full.output, /里有没人用的名字：gone。/)
  assert.equal(stale.run(['--test-name-pattern=first']).status, 0)
  assert.deepEqual(stale.read(), { one: 1, two: 2, gone: 3 }, '比对模式不许动快照文件')
  // 值不同照旧失败，而且不把别的名字说成没人用
  const changed = sandbox({ one: 1, two: 2 }, { one: 1, two: 22 }).run()
  assert.equal(changed.status, 1)
  assert.doesNotMatch(changed.output, /没人用的名字/)
})

test('快照重拍：只跑一部分时，没跑到的名字原样留着；整份跑完且全过，才去掉没人用的', () => {
  const box = sandbox({ one: 0, two: 2, gone: 3 })
  assert.equal(box.run(['--test-name-pattern=first'], true).status, 0)
  assert.deepEqual(box.read(), { gone: 3, one: 1, two: 2 })
  assert.equal(box.run([], true).status, 0)
  assert.deepEqual(box.read(), { one: 1, two: 2 })
  assert.equal(box.run().status, 0)
})
