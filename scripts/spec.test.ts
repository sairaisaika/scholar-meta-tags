/**
 * 规格追溯闸（scripts/check-spec.mjs，与引擎仓是同一份；完整的测试在引擎仓）：这里只验它在本仓能用——
 * 本仓自己的规格通过；标着已实现却没有测试引用 ⇒ 失败；追溯表过期 ⇒ 失败，--write 之后通过。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const script = join(here, 'check-spec.mjs')
const run = (root: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

const FEATURE = `# language: zh-CN
功能: 演示
  一句说明。

  规则: 一条规则

    @DEMO-DEMO-001 @已实现
    场景: 一个场景
      当 发生某事
      那么 得到某个结果
`

function fixture(testText: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'spec-gate-'))
  mkdirSync(join(dir, 'spec'))
  mkdirSync(join(dir, 'test'))
  writeFileSync(join(dir, 'spec/spec.config.json'), JSON.stringify({ prefix: 'DEMO', tests: [{ dir: 'test', match: '\\.test\\.ts$' }] }))
  writeFileSync(join(dir, 'spec/demo.feature'), FEATURE)
  writeFileSync(join(dir, 'test/demo.test.ts'), testText)
  return dir
}

// @spec SMT-SPEC-001
test('本仓自己的规格通过追溯闸', () => {
  const r = run(join(here, '..'))
  assert.equal(r.code, 0, r.out)
})

// @spec SMT-SPEC-002
test('标着已实现却没有测试引用 ⇒ 失败', () => {
  const dir = fixture(`test('没有标记', () => {})\n`)
  try {
    run(dir, '--write')
    const r = run(dir)
    assert.equal(r.code, 1)
    assert.match(r.out, /DEMO-DEMO-001/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// @spec SMT-SPEC-003
test('追溯表过期 ⇒ 失败；--write 之后通过', () => {
  const dir = fixture(`// @spec DEMO-DEMO-001\ntest('有标记', () => {})\n`)
  try {
    assert.equal(run(dir).code, 1)
    assert.equal(run(dir, '--write').code, 0)
    assert.equal(run(dir).code, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
