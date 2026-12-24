/**
 * 浏览器测试自己的结构（spec/hygiene.feature 末尾那条规则）：分段跑法一段坏了不拖垮别的段、段可以点名单跑、
 * 检查的名字清单对得上；找元素不按界面文字与占位符；固定毫秒数的等待只减不增、每处写明原因。
 * 这里不起浏览器：分段跑法用假的段来测，其余读源码。页面上核对什么由 site/test/e2e.mjs 自己在浏览器里跑（pnpm site:test）。
 * 不查的：选择器是拼出来的（变量、模板插值里的文字）看不出来；按序号（nth）找元素不在这条里。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { REPO_ROOT } from './lib/store.js'

const TEST_DIR = join(REPO_ROOT, 'site', 'test')
const E2E = join(TEST_DIR, 'e2e.mjs')
const read = (file: string): string => readFileSync(join(TEST_DIR, file), 'utf8')

interface Result { segment: string | null; name: string; ok: unknown; detail: string }
interface Stage { close: () => Promise<void> }
interface Runner {
  segment: (name: string, run: (s: Stage) => Promise<void>, options?: { always?: boolean }) => void
  check: (name: string, ok: unknown, detail?: string) => void
  run: (open: (name: string) => Promise<Stage>, only?: string[] | null) => Promise<string[]>
  names: () => string[]
  unknown: (only: string[] | null) => string[]
  results: Result[]
  failedSegments: () => Array<string | null>
  checkNames: (ran: string[]) => Record<string, string[]>
  report: () => string[]
}
interface Harness {
  createRunner: (options?: { log?: (line: string) => void }) => Runner
  checkNameProblems: (baseline: Record<string, string[]>, actual: Record<string, string[]>, full: boolean) => string[]
  parseArgs: (argv: string[]) => { help: boolean; list: boolean; updateChecks: boolean; shots: string | null; only: string[] | null }
}
const harness = (): Promise<Harness> => import(pathToFileURL(join(TEST_DIR, 'harness.mjs')).href) as Promise<Harness>

const BASELINE = JSON.parse(read('e2e.checks.json')) as Record<string, string[]>

// @spec SMT-HYGIENE-016
test('浏览器测试的分段跑法：一段出错只红这一段，其余照常跑，报告里有失败的段名', async () => {
  const { createRunner } = await harness()
  const lines: string[] = []
  const closed: string[] = []
  const runner = createRunner({ log: (line) => lines.push(line) })
  runner.segment('first', async () => { runner.check('first: one', true) })
  runner.segment('broken', async () => { runner.check('broken: before', true); throw new Error('boom\nsecond line') })
  runner.segment('wrong', async () => { runner.check('wrong: says no', false, 'why') })
  runner.segment('last', async () => { runner.check('last: one', true) })
  const ran = await runner.run(async (name) => ({ close: async () => { closed.push(name) } }))
  assert.deepEqual(ran, ['first', 'broken', 'wrong', 'last'])
  assert.deepEqual(lines, ['PASS first: one', 'PASS broken: before', 'FAIL broken: ran to the end — boom', 'FAIL wrong: says no — why', 'PASS last: one'])
  // 每段的台面都收了，出错的那段也收
  assert.deepEqual(closed, ['first', 'broken', 'wrong', 'last'])
  assert.deepEqual(runner.failedSegments(), ['broken', 'wrong'])
  const report = runner.report()
  assert.match(report[0]!, /^失败的段：broken、wrong/)
  assert.equal(report.at(-1), '\n3/5 checks passed')
  // 台面开不起来：同样只算这一段红
  const second = createRunner({ log: () => {} })
  second.segment('a', async () => { second.check('a: one', true) })
  second.segment('b', async () => { second.check('b: one', true) })
  await second.run(async (name) => { if (name === 'a') throw new Error('no page'); return { close: async () => {} } })
  assert.deepEqual(second.results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name}`), ['FAIL a: ran to the end', 'PASS b: one'])
  // 全过：报告里没有「失败的段」那一行
  const fine = createRunner({ log: () => {} })
  fine.segment('a', async () => { fine.check('a: one', true) })
  await fine.run(async () => ({ close: async () => {} }))
  assert.deepEqual(fine.report(), ['\n1/1 checks passed'])
  assert.throws(() => fine.segment('a', async () => {}), /段名重复/)
})

// @spec SMT-HYGIENE-016
test('浏览器测试的分段跑法：点名单跑只跑那一段（收尾的总检查照跑）；不认识的段名不起浏览器就退出 2', async () => {
  const { createRunner, parseArgs } = await harness()
  const runner = createRunner({ log: () => {} })
  runner.segment('a', async () => { runner.check('a: one', true) })
  runner.segment('b, with a comma', async () => { runner.check('b: one', true) })
  runner.segment('tail', async () => { runner.check('tail: one', true) }, { always: true })
  assert.deepEqual(await runner.run(async () => ({ close: async () => {} }), ['b, with a comma']), ['b, with a comma', 'tail'])
  assert.deepEqual(runner.unknown(['a', 'nope']), ['nope'])
  assert.deepEqual(runner.unknown(null), [])
  // 段名里可以有逗号：--only 后面整个是一个段名，要跑几段就写几次
  assert.deepEqual(parseArgs(['--only', 'b, with a comma', '--shots', 'out', '--only', 'a']), { help: false, list: false, updateChecks: false, shots: 'out', only: ['b, with a comma', 'a'] })
  assert.equal(parseArgs([]).only, null)
  // 真的命令：--list 列出的段名与名字清单里的段一一对应；不认识的段名退出 2 并列出有哪些段（都不需要构建好的页面）
  const list = spawnSync(process.execPath, [E2E, '--list'], { encoding: 'utf8' })
  assert.equal(list.status, 0, list.stderr)
  assert.deepEqual(list.stdout.trim().split('\n'), Object.keys(BASELINE))
  const bad = spawnSync(process.execPath, [E2E, '--only', 'no such segment'], { encoding: 'utf8' })
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /不认识的段名：no such segment/)
  assert.ok(bad.stderr.includes(Object.keys(BASELINE)[0]!), bad.stderr)
})

/** 源码里 check( 后面写死的名字；带插值的模板换成能匹配任何取值的正则 */
function checkNamesInSource(source: string): { literal: Set<string>; templates: RegExp[] } {
  const literal = new Set<string>()
  const templates: RegExp[] = []
  for (const m of source.matchAll(/(?<![\w$.])check\(\s*(?:'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)/g)) {
    if (m[1] !== undefined) literal.add(m[1].replace(/\\(.)/g, '$1'))
    else if (!m[2]!.includes('${')) literal.add(m[2]!)
    else templates.push(new RegExp(`^${m[2]!.split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`))
  }
  return { literal, templates }
}

// @spec SMT-HYGIENE-016
test('浏览器测试的名字清单：少一条、多一条、同名跑两次、整段没跑都报出来；清单里的名字在测试源码里都找得到', async () => {
  const { checkNameProblems } = await harness()
  const base = { a: ['a: one', 'a: two'], b: ['b: one'] }
  assert.deepEqual(checkNameProblems(base, { a: ['a: one', 'a: two'], b: ['b: one'] }, true), [])
  assert.deepEqual(checkNameProblems(base, { a: ['a: one'], b: ['b: one'] }, true), ['段「a」少了一条检查：a: two'])
  assert.deepEqual(checkNameProblems(base, { a: ['a: one', 'a: two', 'a: ran to the end'], b: ['b: one'] }, true), ['段「a」多了一条清单里没有的检查：a: ran to the end'])
  assert.deepEqual(checkNameProblems(base, { a: ['a: one', 'a: two', 'a: two'], b: ['b: one'] }, true), ['段「a」里同一个名字的检查跑了不止一次：a: two'])
  assert.deepEqual(checkNameProblems(base, { a: ['a: one', 'a: two'] }, true), ['名字清单里的段「b」没有跑'])
  // 点名单跑：只对跑到的段
  assert.deepEqual(checkNameProblems(base, { a: ['a: one', 'a: two'] }, false), [])
  assert.deepEqual(checkNameProblems(base, { c: ['c: one'] }, false), ['段「c」不在名字清单里'])
  // 清单本身：没有空段，名字不重复，每个名字在 e2e.mjs 里都有一处 check 写着它（清单不留测试里已经没有的名字）
  const all = Object.values(BASELINE).flat()
  assert.ok(all.length >= 132, `名字清单只剩 ${all.length} 条检查，比记基线时的 132 条少`)
  assert.equal(new Set(all).size, all.length, '名字清单里有重名的检查')
  for (const [seg, names] of Object.entries(BASELINE)) assert.ok(names.length > 0, `名字清单里的段「${seg}」是空的`)
  const { literal, templates } = checkNamesInSource(read('e2e.mjs'))
  const orphans = all.filter((name) => !literal.has(name) && !templates.some((t) => t.test(name)))
  assert.deepEqual(orphans, [], '名字清单里有 e2e.mjs 里找不到的检查名')
  // 反过来：源码里写死名字的检查都登记了。除外的两类逐条写在这里：只在出错时才有的；
  // 以及真实导出里现在没有可测的对象、被 if 悄悄跳过的（记基线时就没跑到——哪天数据里又有了，整套会报「多了一条」，那时把它登记进清单并从这里删掉）
  const onFailureOnly = (name: string): boolean => name.endsWith(': ran to the end') || name === 'local preview: the page opens'
  const SKIPPED_FOR_LACK_OF_DATA = ['real export: a single-line shard is read as one work']
  assert.deepEqual([...literal].filter((name) => !all.includes(name) && !onFailureOnly(name)), SKIPPED_FOR_LACK_OF_DATA, 'e2e.mjs 里有没登记进名字清单的检查')
})

// ── 找元素与等待 ──────────────────────────────────────────────────────────────

/** 按文字或占位符找元素的写法 */
const TEXT_SELECTOR = /:has-text\(|:text(?:-is|-matches)?\(|(?<![\w$])text=|\bgetBy(?:Text|Placeholder|Label|Title|AltText)\(|\[placeholder/
/** 属性选择器的取值里带非 ASCII 的字 */
const NON_ASCII_ATTRIBUTE = /\[[\w-]+[*^$|~]?=[^\]]*[^\x00-\x7F][^\]]*\]/
/** 拿选择器当第一个参数的调用，参数是写死的字符串且带非 ASCII 的字 */
const NON_ASCII_SELECTOR_CALL = /\.(?:locator|click|dblclick|fill|check|uncheck|hover|focus|press|type|selectOption|setInputFiles|waitForSelector|isVisible|isChecked|isDisabled|getAttribute|\$\$?)\(\s*(?:'(?:\\.|[^'\\])*[^\x00-\x7F](?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*[^\x00-\x7F](?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*[^\x00-\x7F](?:\\.|[^`\\])*`)/

/** 一份浏览器测试源码里按文字找元素的地方：`文件:行号 那一行` */
function textSelectorProblems(file: string, source: string): string[] {
  return source.split('\n').flatMap((line, i) => {
    const code = line.replace(/^\s*\/\/.*$/, '').replace(/^\s*\*.*$/, '')
    return TEXT_SELECTOR.test(code) || NON_ASCII_ATTRIBUTE.test(code) || NON_ASCII_SELECTOR_CALL.test(code) ? [`${file}:${i + 1} ${line.trim().slice(0, 120)}`] : []
  })
}

/** 固定毫秒数的等待：各文件登记的处数。只许删、只许改小；合计不超过 5。每处的上一行（或同一行）要有带「固定等待」字样的注释写明原因。 */
const FIXED_WAITS: Record<string, number> = {
  // 结构快照等异步块稳定：每隔一段时间取一次结构，连着两次相同才算稳（轮询的间隔）
  'site/test/dom-shape.mjs': 1,
  // 「放行之后页面不会自己重取」：要证明一段时间里什么都没发生，没有可以等的事件
  'site/test/e2e.mjs': 1,
}
const FIXED_WAITS_MAX = 5
const FIXED_WAIT = /(?<![\w$.])sleep\(|\.waitForTimeout\(/

function fixedWaits(source: string): Array<{ line: number; explained: boolean }> {
  const lines = source.split('\n')
  return lines.flatMap((line, i) => {
    const code = line.replace(/\/\/.*$/, '')
    if (!FIXED_WAIT.test(code)) return []
    return [{ line: i + 1, explained: line.includes('固定等待') || (lines[i - 1] ?? '').includes('固定等待') }]
  })
}

const BROWSER_TESTS = readdirSync(TEST_DIR).filter((f) => f.endsWith('.mjs')).sort()

// @spec SMT-HYGIENE-017
test('浏览器测试找元素：不按界面文字、不按占位符，选择器里没有非 ASCII 的字', () => {
  assert.ok(BROWSER_TESTS.includes('e2e.mjs') && BROWSER_TESTS.includes('harness.mjs'), '没找到浏览器测试，检查落空了')
  const problems = BROWSER_TESTS.flatMap((f) => textSelectorProblems(`site/test/${f}`, read(f)))
  assert.deepEqual(problems, [], `按文字找元素的地方（改成按属性或结构找，选择器放进 site/test/harness.mjs 的 SEL 表）：\n${problems.join('\n')}`)
  // 假如出现这样的选择器：失败并点出文件与行
  const bad = [
    'await page.click(\'.lang button:has-text("English")\')',
    'await page.click(\'ul.said button:has-text("复录")\')',
    'await page.fill(\'input[required][placeholder*="Methods"]\', \'x\')',
    'const ROW = \'input[aria-label="原文位置"]\'',
    'await page.locator(\'text=Submit\').click()',
    'await page.getByText(\'Submit\').click()',
    'await p.locator(`.chip.${state}:has(small.状态)`).count()',
  ]
  assert.deepEqual(textSelectorProblems('x.mjs', bad.join('\n')).map((p) => p.split(' ')[0]), bad.map((_, i) => `x.mjs:${i + 1}`))
  // 核对页面上显示的文字、注释里提到、按属性与结构找：都不算
  const fine = [
    'check(\'home renders\', t.includes(\'打样书架\') && (await p.locator(\'.result\').innerText()).includes(\'加载\'))',
    '// 原来是 button:has-text("复录")',
    'await p.click(\'ul.said .votes > button.vote:not([aria-pressed])\')',
    'await p.fill(\'input[data-focus="newtag"]\', \'中文标签\')',
    'await p.waitForFunction(() => document.body.innerText.includes(\'没取到\'))',
  ]
  assert.deepEqual(textSelectorProblems('x.mjs', fine.join('\n')), [])
})

// @spec SMT-HYGIENE-017
test('浏览器测试的固定等待：不比登记的多，合计不超过 5 处，每处写明留着的原因', () => {
  const actual = new Map<string, Array<{ line: number; explained: boolean }>>(BROWSER_TESTS.map((f) => [`site/test/${f}`, fixedWaits(read(f))] as const).filter(([, waits]) => waits.length > 0))
  for (const [file, waits] of actual) {
    const allowed = FIXED_WAITS[file]
    assert.ok(allowed !== undefined, `${file} 里有 ${waits.length} 处固定毫秒数的等待，又不在登记表里：换成等元素、等文字或等请求（site/test/harness.mjs 的 settled / open）`)
    assert.ok(waits.length <= allowed, `${file} 里固定毫秒数的等待有 ${waits.length} 处，比登记的 ${allowed} 处多`)
    const bare = waits.filter((w) => !w.explained).map((w) => `${file}:${w.line}`)
    assert.deepEqual(bare, [], '这些固定等待没有写明原因（在上一行或同一行的注释里写「固定等待」与留着的理由）')
  }
  // 登记表只许变小：已经没有的要删，变少了的要改数
  for (const [file, allowed] of Object.entries(FIXED_WAITS)) assert.equal(actual.get(file)?.length ?? 0, allowed, `登记表过期：${file} 现在是 ${actual.get(file)?.length ?? 0} 处，把登记的 ${allowed} 改掉`)
  assert.ok(Object.values(FIXED_WAITS).reduce((a, b) => a + b, 0) <= FIXED_WAITS_MAX, `固定等待合计超过 ${FIXED_WAITS_MAX} 处`)
  // 数法：sleep(…) 与 waitForTimeout(…) 都算；注释里写的、带超时上限的等待（等事件、等元素）不算
  assert.deepEqual(fixedWaits('await sleep(200)\n// 固定等待：要证明什么都没发生\nawait p.waitForTimeout(700)\n// await sleep(1)\nawait p.waitForSelector(\'x\', { timeout: 5000 })\n'), [{ line: 1, explained: false }, { line: 3, explained: true }])
})
