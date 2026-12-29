/**
 * 一次推送归哪个工作流导出：`push-scope.sh` 在临时仓里真跑一遍；两个工作流的触发路径与条件照文字核对
 * （工作流本身只有 GitHub 能跑，这里核对不到它的排队与取消）。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { REPO_ROOT } from './lib/store.js'

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
/** Windows 上 PATH 里的 bash 可能是另一个系统的：用 git 自带的那个 */
const BASH = process.platform === 'win32' ? join(git(REPO_ROOT, '--exec-path'), '..', '..', '..', 'bin', 'bash.exe') : 'bash'
const SCRIPT = join(REPO_ROOT, 'scripts', 'push-scope.sh')
const scope = (cwd: string, before: string, after = 'HEAD'): string =>
  execFileSync(BASH, [SCRIPT.split('\\').join('/'), before, after], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').join(' ')
const workflow = (name: string): string => readFileSync(join(REPO_ROOT, '.github', 'workflows', `${name}.yml`), 'utf8')

// @spec SMT-EXPORT-015
test('一次推送动了哪边：只动数据、只动贡献包、两边都动、都没动；说不准时两项都不下结论', () => {
  const root = mkdtempSync(join(tmpdir(), 'smt-scope-'))
  const commit = (...files: string[]): string => {
    for (const f of files) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), `${Math.random()}\n`) }
    git(root, 'add', '-A')
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x')
    return git(root, 'rev-parse', 'HEAD')
  }
  try {
    git(root, 'init', '-q')
    git(root, 'config', 'core.autocrlf', 'false')
    const start = commit('README.md')
    const data = commit('data/a.jsonl')
    const pack = commit('imports/a.json')
    const both = commit('imports/b.json', 'package.json')
    const neither = commit('README.md')
    assert.equal(scope(root, start, data), 'imports=false export=true')
    assert.equal(scope(root, data, pack), 'imports=true export=false')
    assert.equal(scope(root, pack, both), 'imports=true export=true')
    assert.equal(scope(root, both, neither), 'imports=false export=false')
    // 一次推送里有几个提交：看的是整次推送，不是最后一个提交
    assert.equal(scope(root, start, neither), 'imports=true export=true')
    // 把贡献包挪出目录也算动了
    git(root, 'mv', 'imports/a.json', 'moved.json')
    commit()
    assert.equal(scope(root, neither), 'imports=true export=false')
    for (const unknown of ['', '0'.repeat(40), 'f'.repeat(40)]) assert.equal(scope(root, unknown), 'imports=unknown export=unknown')
    // GitHub 判断触发路径只看前 300 个文件：再多就说不准 import 工作流触发了没有
    const base = commit('README.md')
    commit('imports/z.json', ...Array.from({ length: 298 }, (_, i) => `data/n${i}`))
    assert.equal(scope(root, base), 'imports=true export=true')
    commit('data/one-more')
    assert.equal(scope(root, base), 'imports=unknown export=unknown')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// @spec SMT-EXPORT-015
test('两个工作流问的是同一个判断：路径单子与导出的触发路径相同，条件互补', () => {
  const exportYml = workflow('export')
  const importYml = workflow('import')
  const triggers = [...exportYml.slice(exportYml.indexOf('    paths:'), exportYml.indexOf('\npermissions:')).matchAll(/- '([^']+)'/g)].map((m) => m[1]!.replace('/**', ''))
  const asked = /^export_paths=\(([^)]*)\)$/m.exec(readFileSync(SCRIPT, 'utf8'))![1]!.split(' ')
  assert.ok(triggers.length > 0)
  assert.deepEqual(asked, triggers)
  for (const text of [exportYml, importYml]) assert.match(text, /bash scripts\/push-scope\.sh "\$BEFORE" "\$AFTER"/)
  // 推送动了贡献包：export 不导出；import 除非确知没动导出要看的路径，否则都导出，入库失败也不拦
  assert.ok(exportYml.includes("if: ${{ !cancelled() && needs.scope.outputs.imports != 'true' }}"))
  assert.ok(importYml.includes("if: ${{ !cancelled() && (needs.import.outputs.changed == 'true' || (github.event_name == 'push' && needs.scope.outputs.export != 'false')) }}"))
  // 并发组在作业上，不在整个工作流上：只做判断的运行不会取消别人的导出
  for (const text of [exportYml, importYml]) assert.doesNotMatch(text, /^concurrency:/m)
})
