/**
 * 命令行：每个命令带 `--help` 只打印用法、不做事；少给了必须的东西（只追加闸的基准、抹名的盐）就明说，不装作检查过。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { REPO_ROOT, appendAssertions, annotationId, listFiles, sha256 } from './lib/store.js'
import { makeTempRepo } from './lib/test-fixtures.js'
import { main as abstractsMain } from './abstracts.js'
import { main as checkMain } from './check.js'
import { main as evaluateMain } from './evaluate.js'
import { main as exportMain } from './export.js'
import { main as importMain } from './import.js'
import { main as intakeMain } from './intake.js'
import { main as redactMain } from './redact.js'
import { main as replayMain } from './replay.js'
import { main as sampleMain } from './sample.js'
import { main as tagMain } from './tag.js'

const AT = '2026-11-23T00:00:00Z'
/** 仓里每个文件的校验码：跑命令前后各拍一次，一样才算「什么都没写」 */
const snapshot = (root: string): Record<string, string> => Object.fromEntries(listFiles(root).map((f) => [relative(root, f), sha256(readFileSync(f))]))

/** 把标准输出、标准错误都收起来；期间任何出网都记一笔并失败 */
async function quiet<T>(run: () => Promise<T>): Promise<{ value: T; out: string; err: string; fetches: number }> {
  const keep = { log: console.log, error: console.error, fetch: globalThis.fetch }
  const out: string[] = []
  const err: string[] = []
  let fetches = 0
  console.log = (...a: unknown[]) => { out.push(a.join(' ')) }
  console.error = (...a: unknown[]) => { err.push(a.join(' ')) }
  globalThis.fetch = (async () => { fetches++; throw new Error('测试里不出网') }) as typeof fetch
  try { return { value: await run(), out: out.join('\n'), err: err.join('\n'), fetches } } finally { console.log = keep.log; console.error = keep.error; globalThis.fetch = keep.fetch }
}

function repoWithLedger(): string {
  const root = makeTempRepo()
  mkdirSync(join(root, 'imports'), { recursive: true })
  const base = { work_id: 'doi:10.1000/h.1', kind: 'tag' as const, op: 'add' as const, subject: 'tag:adhd', by: { kind: 'person' as const, id: 'gh:1', tier: 'contributor' as const }, payload: { kind: 'tag' as const, tag: 'ADHD' }, source: { issue: 1, form: 'annotate/1' } }
  appendAssertions([{ id: annotationId(base), at: AT, ...base, note: null, supersedes: null }], AT, root)
  writeFileSync(join(root, 'data', 'actors.jsonl'), `${JSON.stringify({ id: 'gh:1', login: 'someone', seen_at: AT })}\n`)
  // 一个合规的贡献包：不带 --help 时 bulk 会把它写进账本
  writeFileSync(join(root, 'imports', 'pack.json'), JSON.stringify({ tagger: { id: 'help-model', version: '1' }, items: [{ work_id: 'doi:10.1000/h.2', tags: [{ tag: 'Sleep', confidence: 0.9 }] }] }))
  return root
}

/** 每个命令：不带 --help 时会写文件或出网的一组参数 */
const COMMANDS: Record<string, (root: string) => Promise<number>> = {
  abstracts: (root) => abstractsMain(['prepare', 'design', '--root', root, '--help']),
  check: (root) => checkMain(['--root', root, '--export', 'export/v1', '--help']),
  evaluate: (root) => evaluateMain(['--root', root, '--help']),
  export: (root) => exportMain(['--root', root, '--out', 'export/v1', '--help']),
  import: (root) => importMain(['--root', root, '--cards', '5', '--help'], {}),
  intake: () => intakeMain(['--help'], { GH_TOKEN: 'x', GH_REPO: 'nobody/nothing' }),
  redact: (root) => redactMain(['gh:1', '--root', root, '--help'], { REDACT_SALT: 'salt' }),
  replay: (root) => replayMain(['--root', root, '--help'], { GH_TOKEN: 'x', GH_REPO: 'nobody/nothing' }),
  sample: (root) => sampleMain(['--root', root, '--help'], {}),
  tag: (root) => tagMain(['--root', root, '--harvest', '5', '--help'], {}),
}

// @spec SMT-CLI-001
test('每个命令带 --help：只打印用法，不写文件、不出网，退出码 0', async () => {
  // 包说明里的每一条命令都要有着落：跑 scripts/<名字>.ts 的在上面的表里，不经 tsx 入口的在下面那条测试的表里，
  // 其余只能是明说不认 --help 的三条——加了新命令而没接 --help，这里先红
  const scripts = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
  const files = [...new Set(Object.values(scripts).flatMap((cmd) => [...cmd.matchAll(/tsx scripts\/([\w-]+)\.ts/g)].map((m) => m[1]!)))].sort()
  assert.deepEqual(files, Object.keys(COMMANDS).sort())
  const viaTsx = Object.keys(scripts).filter((name) => /tsx scripts\/[\w-]+\.ts/.test(scripts[name]!))
  assert.deepEqual(Object.keys(scripts).filter((name) => !viaTsx.includes(name) && !(name in OTHER_ENTRIES)).sort(), [...NO_HELP].sort())
  // 表里写的入口就是包说明里那条命令跑的文件
  for (const [name, entry] of Object.entries(OTHER_ENTRIES)) assert.ok(scripts[name]!.endsWith(entry.join(' ')) || scripts[name]!.includes(`${entry.join(' ')} `), `${name}: ${scripts[name]}`)
  for (const [name, run] of Object.entries(COMMANDS)) {
    const root = repoWithLedger()
    const before = snapshot(root)
    const r = await quiet(() => run(root))
    assert.equal(r.value, 0, `${name} --help 的退出码`)
    assert.match(r.out, /^用法：pnpm /, `${name} --help 的输出要以「用法：pnpm 」开头`)
    assert.equal(r.err, '', `${name} --help 不该有错误输出`)
    assert.equal(r.fetches, 0, `${name} --help 不该出网`)
    assert.deepEqual(snapshot(root), before, `${name} --help 不该动任何文件`)
    // -h 是同一回事
    const short = await quiet(() => (name === 'intake' ? intakeMain(['-h'], {}) : name === 'replay' ? replayMain(['-h'], {}) : name === 'sample' ? sampleMain(['-h', '--root', root], {}) : name === 'import' ? importMain(['-h', '--root', root], {}) : name === 'redact' ? redactMain(['-h'], {}) : name === 'tag' ? tagMain(['-h', '--root', root], {}) : name === 'abstracts' ? abstractsMain(['-h']) : name === 'check' ? checkMain(['-h']) : name === 'evaluate' ? evaluateMain(['-h']) : exportMain(['-h', '--root', root])))
    assert.deepEqual([short.value, short.out], [0, r.out], `${name} -h`)
    assert.deepEqual(snapshot(root), before)
  }
})

/** 不经 `tsx scripts/<名字>.ts` 的命令 → 它跑的入口（node 的参数）。每一条都要认 --help */
const OTHER_ENTRIES: Record<string, string[]> = {
  'check:spec': ['scripts/check-spec.mjs'],
  spec: ['scripts/check-spec.mjs', '--write'],
  'site:build': ['site/build.ts'],
  'site:dev': ['site/build.ts', '--watch'],
  'site:serve': ['site/serve.mjs'],
  'site:test': ['site/test/run.mjs'],
  'site:live': ['site/test/live.mjs'],
}
/** 明说不认 --help 的三条：参数原样交给测试器与编译器（README 与 CONTRIBUTING 里写着） */
const NO_HELP = ['test', 'test:scale', 'typecheck']

// @spec SMT-CLI-001
test('一串命令连着跑的 site:test、连线上的 site:live、浏览器检查本身：带 --help 只打印用法，不导出、不构建、不起浏览器、不连线上', () => {
  const marks = [join(REPO_ROOT, 'export', 'v1', 'manifest.json'), join(REPO_ROOT, 'site', 'dist', 'index.html'), join(REPO_ROOT, 'site', 'dist', 'main.js')]
  const stamp = () => marks.map((f) => (existsSync(f) ? statSync(f).mtimeMs : null))
  const before = stamp()
  // 断网的环境变量：真去连线上的话这里会拿到「没取到」而不是用法
  const env = { ...process.env, GH_REPO: 'nobody/nothing' }
  for (const [args, head] of [
    [['site/test/run.mjs', '--help'], /^用法：pnpm site:test/],
    [['site/test/run.mjs', '--shots', 'somewhere', '-h'], /^用法：pnpm site:test/],
    [['site/test/e2e.mjs', '--shots', 'somewhere', '--help'], /^用法：pnpm site:test/],
    [['site/test/live.mjs', '--help'], /^用法：pnpm site:live/],
    [['site/test/live.mjs', 'https://example.invalid', '-h'], /^用法：pnpm site:live/],
  ] as const) {
    const out = execFileSync(process.execPath, [...args], { cwd: REPO_ROOT, encoding: 'utf8', env, timeout: 20000 })
    assert.match(out, head, args.join(' '))
    assert.doesNotMatch(out, /PASS|FAIL|导出到|没取到/, args.join(' '))
  }
  assert.deepEqual(stamp(), before)
  assert.ok(!existsSync(join(REPO_ROOT, 'somewhere')))
})

// @spec SMT-CLI-001
test('不经 tsx 入口的三个命令（规格追溯闸、页面构建、本地预览）带 --help 同样只打印用法', () => {
  const trace = join(REPO_ROOT, 'spec', 'TRACE.md')
  const traceBefore = readFileSync(trace, 'utf8')
  const spec = execFileSync(process.execPath, ['scripts/check-spec.mjs', '--write', '--help'], { cwd: REPO_ROOT, encoding: 'utf8' })
  assert.match(spec, /^用法：pnpm /)
  assert.equal(readFileSync(trace, 'utf8'), traceBefore)
  const dist = join(REPO_ROOT, 'site', 'dist', 'index.html')
  const distBefore = existsSync(dist) ? statSync(dist).mtimeMs : null
  const build = execFileSync(process.execPath, ['--import', 'tsx', 'site/build.ts', '--help'], { cwd: REPO_ROOT, encoding: 'utf8' })
  assert.match(build, /^用法：pnpm /)
  assert.equal(existsSync(dist) ? statSync(dist).mtimeMs : null, distBefore)
  // 本地预览：带 --help 不起服务（起了的话这一句不会返回）；-h 同样
  const serve = execFileSync(process.execPath, ['site/serve.mjs', '--port', '0', '--help'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 20000 })
  assert.match(serve, /^用法：pnpm site:serve/)
  assert.equal(execFileSync(process.execPath, ['site/serve.mjs', '-h'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 20000 }), serve)
})

// @spec SMT-SITE-025
test('本地预览：页面还没构建、参数缺值时说清楚并以用法错误退出，不起一个空服务', () => {
  const empty = makeTempRepo()
  for (const [args, pattern] of [[['--dir', empty], /没有 index\.html：页面还没构建。先运行 pnpm export && pnpm site:build/], [['--port'], /--port 后面要写值/], [['--port', 'abc'], /--port 要是 0 到 65535 的整数/]] as const) {
    let status: number | null = 0
    let stderr = ''
    try { execFileSync(process.execPath, ['site/serve.mjs', ...args], { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }) }
    catch (e) { status = (e as { status: number | null }).status; stderr = String((e as { stderr: unknown }).stderr) }
    assert.equal(status, 2, args.join(' '))
    assert.match(stderr, pattern)
  }
})

// @spec SMT-CLI-002
test('只追加闸没给基准、抹名没给盐：说清缺什么，退出码 2，什么都不改', async () => {
  const root = repoWithLedger()
  const before = snapshot(root)
  // --append-only 后面什么都没有，或紧跟着另一个参数：都是「没给基准」
  for (const argv of [['--root', root, '--append-only'], ['--append-only', '--root', root]]) {
    const r = await quiet(() => checkMain(argv))
    assert.equal(r.value, 2)
    assert.match(r.err, /--append-only 后面要写基准/)
    assert.doesNotMatch(r.out, /结构闸通过/)
  }
  // 给了空串是另一回事：工作流在新分支上就是这么传的，如实说没比（见只追加闸的场景）
  const empty = await quiet(() => checkMain(['--root', root, '--append-only', '']))
  assert.equal(empty.value, 0)
  assert.match(empty.out, /没有基准可比（这次没比，不是通过）/)

  const noSalt = await quiet(() => redactMain(['gh:1', '--root', root], {}))
  assert.equal(noSalt.value, 2)
  assert.match(noSalt.err, /REDACT_SALT/)
  assert.doesNotMatch(noSalt.err, /\n\s+at /) // 不是一屏堆栈
  assert.deepEqual(snapshot(root), before)
  // 账号写得不对也是用法问题
  const badId = await quiet(() => redactMain(['octocat', '--root', root], { REDACT_SALT: 'salt' }))
  assert.equal(badId.value, 2)
  assert.deepEqual(snapshot(root), before)
})
