/**
 * 浏览器测试自己的结构（spec/hygiene.feature 末尾那条规则）：分段跑法一段坏了不拖垮别的段、段可以点名单跑、
 * 检查的名字清单对得上；找元素不按界面文字与占位符；固定毫秒数的等待只减不增、每处写明原因。
 * 这里不起浏览器：分段跑法用假的段来测，台面与等待工具（每段一个新的上下文、settled / onlyInFlight / go / setLocale）用假的浏览器与假的页面来测，
 * 其余读源码。页面上核对什么由 site/test/e2e.mjs 自己在浏览器里跑（pnpm site:test）。
 * 不查的：选择器是拼出来的（变量、模板插值里的文字）看不出来；按序号（nth）找元素不在这条里。
 * 固定等待只认 sleep(…)、waitForTimeout(…) 与直接调用的 setTimeout(…)：把句柄存下来的 setTimeout（`x = setTimeout(…)`，带 clearTimeout 的上限）不算，
 * 换个名字引进来的定时器、跨行拼出来的写法认不出，靠评审。
 * 假页面只按先后记下等待工具对页面做了什么、按脚本回答它问的话：钉住的是「等到什么才返回」，页面在真浏览器里是否真的那样变，仍由 e2e.mjs 整套在跑。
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
interface FakeRequest { url: () => string; failure: () => { errorText: string } }
interface FakePage {
  calls: string[]
  /** 接下来还要答几次「页面还在取」 */
  busyLeft: number
  lang: string
  at: string
  on: (event: string, fn: (x: never) => void) => void
  emit: (event: string, x: unknown) => void
  url: () => string
  waitForEvent: (name: string, options?: { timeout?: number }) => Promise<void>
  evaluate: (fn: unknown) => Promise<unknown>
  goto: (to: string) => Promise<void>
  waitForSelector: (selector: string) => Promise<void>
  getAttribute: (selector: string, name: string) => Promise<string>
  click: (selector: string) => Promise<void>
  setDefaultTimeout: (ms: number) => void
}
interface FakeContext { options: unknown; closed: boolean; newPage: () => Promise<FakePage>; close: () => Promise<void> }
interface BrowserStage extends Stage {
  context: (options?: unknown) => Promise<FakeContext>
  page: () => Promise<FakePage>
  faultPage: (options?: { timeout?: number }) => Promise<FakePage>
  pageIn: (context: FakeContext) => Promise<FakePage>
}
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
  openBrowser: (options: { shots: string | null; consoleErrors: string[]; launch: () => Promise<unknown> }) => Promise<{ open: (segment?: string) => Promise<BrowserStage>; close: () => Promise<void> }>
  settled: (p: FakePage, options?: { timeout?: number }) => Promise<void>
  onlyInFlight: (p: FakePage, hung: (url: string) => boolean, options?: { timeout?: number }) => Promise<void>
  go: (p: FakePage, to: string) => Promise<void>
  open: (p: FakePage, to: string) => Promise<void>
  setLocale: (p: FakePage, locale: string) => Promise<void>
  consoleText: (m: { text: () => string; location: () => { url: string } }) => string
  expected404: (message: string, options?: { noExport?: string | null; listed?: string[] }) => boolean
  injected500: (message: string) => boolean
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
  // --only 后面没跟段名：不当成没写（那样会悄悄跑整套），记成一个空的段名，开跑前按不认识的段名退出
  assert.deepEqual(parseArgs(['--only']).only, [''])
  assert.deepEqual(parseArgs(['--only', 'a', '--only']).only, ['a', ''])
  assert.deepEqual(runner.unknown(['']), [''])
  // 真的命令：--list 列出的段名与名字清单里的段一一对应；不认识的段名退出 2 并列出有哪些段（都不需要构建好的页面）
  const list = spawnSync(process.execPath, [E2E, '--list'], { encoding: 'utf8' })
  assert.equal(list.status, 0, list.stderr)
  assert.deepEqual(list.stdout.trim().split('\n'), Object.keys(BASELINE))
  const bad = spawnSync(process.execPath, [E2E, '--only', 'no such segment'], { encoding: 'utf8' })
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /不认识的段名：no such segment/)
  assert.ok(bad.stderr.includes(Object.keys(BASELINE)[0]!), bad.stderr)
  const bare = spawnSync(process.execPath, [E2E, '--only'], { encoding: 'utf8' })
  assert.equal(bare.status, 2)
  assert.match(bare.stderr, /不认识的段名：（--only 后面没有写段名）/)
  assert.ok(bare.stderr.includes(Object.keys(BASELINE)[0]!), bare.stderr)
})

// ── 台面与等待工具：假的浏览器、假的页面 ────────────────────────────────────────

/**
 * 假页面：记下等待工具对它做了什么（calls），按脚本回答。页面里跑的函数在这里不跑，
 * 靠函数源码里的标志认出问的是哪一句（过两帧 / 还在取吗 / 给旧的 main 做记号）；等待工具换了问法，这里认不出就抛错。
 */
function fakePage(): FakePage {
  const handlers = new Map<string, Array<(x: unknown) => void>>()
  const page: FakePage = {
    calls: [],
    busyLeft: 0,
    lang: 'zh-CN',
    at: 'about:blank',
    on: (event, fn) => { handlers.set(event, [...(handlers.get(event) ?? []), fn as (x: unknown) => void]) },
    emit: (event, x) => { for (const fn of handlers.get(event) ?? []) fn(x) },
    url: () => page.at,
    // 真的那个等到事件或超时；这里一律很快超时，等待工具自己会回头再看在途的请求
    waitForEvent: () => new Promise((_, no) => { setTimeout(() => no(new Error('timeout')), 2) }),
    evaluate: async (fn) => {
      const source = String(fn)
      if (source.includes('requestAnimationFrame')) { page.calls.push('two frames'); return undefined }
      if (source.includes('data-export-gap')) { page.calls.push('busy?'); if (page.busyLeft > 0) { page.busyLeft--; return true } return false }
      if (source.includes('data-stale')) { page.calls.push('mark old main'); return undefined }
      if (source === '() => 0') { page.calls.push('tick'); return 0 }
      throw new Error(`假页面不认识这段页面脚本：${source.slice(0, 80)}`)
    },
    goto: async (to) => { page.calls.push(`goto ${to}`); page.at = to },
    waitForSelector: async (selector) => { page.calls.push(`wait ${selector}`) },
    getAttribute: async () => page.lang,
    click: async (selector) => { page.calls.push(`click ${selector}`) },
    setDefaultTimeout: () => {},
  }
  return page
}

/** 假浏览器：只会开上下文，上下文只会开假页面；记下开过哪些、收了哪些 */
function fakeBrowser(): { contexts: FakeContext[]; newContext: (options?: unknown) => Promise<FakeContext>; close: () => Promise<void> } {
  const contexts: FakeContext[] = []
  return {
    contexts,
    newContext: async (options) => {
      const context: FakeContext = { options, closed: false, newPage: async () => Object.assign(fakePage(), { context }), close: async () => { context.closed = true } }
      contexts.push(context)
      return context
    },
    close: async () => {},
  }
}

async function fakeStages(): Promise<{ browser: ReturnType<typeof fakeBrowser>; errors: string[]; open: (segment?: string) => Promise<BrowserStage> }> {
  const { openBrowser } = await harness()
  const browser = fakeBrowser()
  const errors: string[] = []
  const { open } = await openBrowser({ shots: null, consoleErrors: errors, launch: async () => browser })
  return { browser, errors, open }
}

/** 一个等待现在到哪了：已经返回、抛了错，还是仍在等（给它 40 毫秒） */
const stateOf = (waiting: Promise<void>): Promise<string> => Promise.race([
  waiting.then(() => 'returned', (e: Error) => `threw: ${e.message}`),
  new Promise<string>((ok) => { setTimeout(() => ok('waiting'), 40) }),
])
const request = (url: string): FakeRequest => ({ url: () => url, failure: () => ({ errorText: 'net::ERR_FAILED' }) })
const contextOf = (p: FakePage): FakeContext => (p as FakePage & { context: FakeContext }).context

// @spec SMT-HYGIENE-016
test('浏览器测试的台面：每段一个新的浏览器上下文，段收了上下文也收；记下的脚本错误带着出处的段名', async () => {
  const { browser, errors, open } = await fakeStages()
  const a = await open('seg a')
  const a1 = await a.page()
  const a2 = await a.faultPage()
  const b = await open('seg b')
  const b1 = await b.page()
  // 同一段里的页面共用一个上下文（草稿要留着），另一段是另一个
  assert.equal(contextOf(a1), contextOf(a2))
  assert.notEqual(contextOf(a1), contextOf(b1))
  assert.equal(browser.contexts.length, 2)
  // 段自己另开的上下文（窄屏）也算在这一段名下，一起收
  const narrow = await a.context({ viewport: { width: 320, height: 667 } })
  assert.deepEqual(narrow.options, { viewport: { width: 320, height: 667 } })
  await a.close()
  assert.deepEqual(browser.contexts.map((c) => c.closed), [true, false, true])
  await b.close()
  assert.deepEqual(browser.contexts.map((c) => c.closed), [true, true, true])
  // 脚本错误、控制台错误与警告、失败的请求：记下来时带着是哪一段的页面；faultPage 只收脚本异常
  a1.emit('pageerror', { message: 'boom' })
  a1.emit('console', { type: () => 'warning', text: () => 'careful' })
  a1.emit('console', { type: () => 'log', text: () => 'chatter' })
  a2.emit('console', { type: () => 'error', text: () => 'injected failure' })
  a2.emit('pageerror', { message: 'boom in the fault page' })
  b1.emit('console', { type: () => 'error', text: () => 'seen in pageIn too' })
  b1.emit('requestfailed', { url: () => 'http://x/y', failure: () => ({ errorText: 'net::ERR_ABORTED' }) })
  assert.deepEqual(errors, ['(seg a) [pageerror] boom', '(seg a) [warning] careful', '(seg a) [pageerror] boom in the fault page', '(seg b) [error] seen in pageIn too', '(seg b) [requestfailed] http://x/y net::ERR_ABORTED'])
})

// @spec SMT-HYGIENE-017
test('浏览器测试等页面静下来（settled）：等在途的请求结束、等「还在取」的占位消失，等不到就抛错；没经台面开的页面直接抛错', async () => {
  const { settled } = await harness()
  const { open } = await fakeStages()
  const s = await open('seg')
  // 没有在途的请求、没有占位：过两帧、看一眼就返回
  const idle = await s.page()
  await settled(idle)
  assert.deepEqual(idle.calls, ['two frames', 'busy?'])
  // 请求在途：不返回；一个结束了还有一个：仍不返回；失败也算结束：都结束了才返回
  const p = await s.page()
  const r1 = request('http://x/export/v1/works/ab.jsonl')
  const r2 = request('http://x/export/v1/suggestions/ab.jsonl')
  p.emit('request', r1)
  p.emit('request', r2)
  const waiting = settled(p)
  assert.equal(await stateOf(waiting), 'waiting')
  assert.deepEqual(p.calls, [], '请求还在途就去看页面了')
  p.emit('requestfinished', r1)
  assert.equal(await stateOf(waiting), 'waiting')
  p.emit('requestfailed', r2)
  assert.equal(await stateOf(waiting), 'returned')
  // 有「还在取」的占位：一直看到它消失
  const loading = await s.page()
  loading.busyLeft = 3
  await settled(loading)
  assert.equal(loading.calls.filter((c) => c === 'busy?').length, 4)
  // 看页面的那一下又冒出新的请求：回头接着等
  const late = await s.page()
  const r3 = request('http://x/export/v1/neighbors/ab.jsonl')
  const evaluate = late.evaluate
  let first = true
  late.evaluate = async (fn) => { if (first) { first = false; late.emit('request', r3) } return evaluate(fn) }
  const lateWaiting = settled(late)
  assert.equal(await stateOf(lateWaiting), 'waiting')
  late.emit('requestfinished', r3)
  assert.equal(await stateOf(lateWaiting), 'returned')
  // 等不到头：抛错并说清是哪一种、哪一页
  const stuck = await s.page()
  stuck.at = 'http://x/#/w/stuck'
  stuck.emit('request', r1)
  await assert.rejects(settled(stuck, { timeout: 30 }), /settled: 等了 30 毫秒仍有在途的请求（http:\/\/x\/#\/w\/stuck）/)
  const spinning = await s.page()
  spinning.busyLeft = Infinity
  await assert.rejects(settled(spinning, { timeout: 30 }), /settled: 等了 30 毫秒页面仍在加载/)
  // 自己另开的上下文：经台面的 pageIn 开才登记；直接 newPage 出来的没登记，拿去等就抛错（不当成「没有在途的请求」）
  const other = await s.context({})
  const viaStage = await s.pageIn(other)
  viaStage.emit('request', r1)
  assert.equal(await stateOf(settled(viaStage, { timeout: 200 })), 'waiting')
  const direct = await other.newPage()
  await assert.rejects(settled(direct), /settled: 这个页面没有登记在途的请求/)
})

// @spec SMT-HYGIENE-017
test('浏览器测试等到只剩挂住的请求（onlyInFlight）：别的请求没结束不返回，一个挂住的都没有也不返回', async () => {
  const { onlyInFlight } = await harness()
  const { open } = await fakeStages()
  const s = await open('seg')
  const hung = (url: string): boolean => url.includes('/neighbors/')
  const p = await s.page()
  const held = request('http://x/export/v1/neighbors/ab.jsonl')
  const other = request('http://x/export/v1/works/ab.jsonl')
  p.emit('request', held)
  p.emit('request', other)
  const waiting = onlyInFlight(p, hung)
  assert.equal(await stateOf(waiting), 'waiting')
  p.emit('requestfinished', other)
  assert.equal(await stateOf(waiting), 'returned')
  // 返回之前让页面转了两下、又看了一眼
  assert.deepEqual(p.calls, ['tick', 'tick'])
  // 一个在途的都没有（挂住的那个还没发出去）：不算数，等到超时抛错
  const none = await s.page()
  await assert.rejects(onlyInFlight(none, hung, { timeout: 30 }), /onlyInFlight: 等了 30 毫秒/)
  // 别的请求一直不结束：抛错并列出还在途的
  const busy = await s.page()
  busy.emit('request', held)
  busy.emit('request', other)
  await assert.rejects(onlyInFlight(busy, hung, { timeout: 30 }), /在途的请求还有 .*neighbors\/ab\.jsonl .*works\/ab\.jsonl/)
  const direct = await (await s.context({})).newPage()
  await assert.rejects(onlyInFlight(direct, hung), /onlyInFlight: 这个页面没有登记在途的请求/)
})

// @spec SMT-HYGIENE-017
test('浏览器测试换地址与切语言（go / open / setLocale）：换地址等到新的一页画出来，切语言等到 <html lang> 换过来', async () => {
  const { go, open: openPage, setLocale } = await harness()
  const { open } = await fakeStages()
  const s = await open('seg')
  // 换地址：先给旧的 main 做记号，换过去，等到没有记号的 main 出现
  const p = await s.page()
  await go(p, 'http://x/#/about')
  assert.deepEqual(p.calls, ['mark old main', 'goto http://x/#/about', 'wait main:not([data-stale])'])
  // 地址没变：不做记号（页面不会重画，做了记号就等不到头）
  p.calls.length = 0
  await go(p, 'http://x/#/about')
  assert.deepEqual(p.calls, ['goto http://x/#/about', 'wait main:not([data-stale])'])
  // open＝换地址，再等页面静下来
  p.calls.length = 0
  p.busyLeft = 1
  await openPage(p, 'http://x/#/')
  assert.deepEqual(p.calls, ['mark old main', 'goto http://x/#/', 'wait main:not([data-stale])', 'two frames', 'busy?', 'two frames', 'busy?'])
  // 切语言：现在不是那种语言就按没按下的那个按钮，然后等 <html lang>；已经是了只等不按
  p.calls.length = 0
  await setLocale(p, 'en')
  assert.deepEqual(p.calls, ['click .lang button[aria-pressed="false"]', 'wait html[lang="en"]'])
  p.calls.length = 0
  p.lang = 'en'
  await setLocale(p, 'en')
  assert.deepEqual(p.calls, ['wait html[lang="en"]'])
  p.calls.length = 0
  await setLocale(p, 'zh')
  assert.deepEqual(p.calls, ['click .lang button[aria-pressed="false"]', 'wait html[lang="zh-CN"]'])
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
/** sleep(…)、waitForTimeout(…)、直接调用的 setTimeout(…)（`new Promise((ok) => setTimeout(ok, 300))` 这一类）。句柄存下来的 setTimeout、别的对象上的 .setTimeout 不算。 */
const FIXED_WAIT = /(?<![\w$.])sleep\(|\.waitForTimeout\(|(?<![\w$.]|=\s*)setTimeout\(/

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
  // 用 setTimeout 包一层的固定等待同样算；存下句柄、等到了就 clearTimeout 的上限不算，别的对象上的 .setTimeout（套接字的超时）不算
  assert.deepEqual(fixedWaits('await new Promise((ok) => setTimeout(ok, 300))\nawait new Promise((ok) => {\n  setTimeout(ok, 300)\n})\nconst giveUp = setTimeout(ok, 5000)\nsocket.setTimeout(1500, () => done(false))\nimport { setTimeout as sleep } from \'node:timers/promises\'\n').map((w) => w.line), [1, 3])
  assert.deepEqual(fixedWaits('await sleep(200)\n// 固定等待：要证明什么都没发生\nawait p.waitForTimeout(700)\n// await sleep(1)\nawait p.waitForSelector(\'x\', { timeout: 5000 })\n'), [{ line: 1, explained: false }, { line: 3, explained: true }])
})

// @spec SMT-SITE-032
test('控制台里的 404：只放过索引没列的建议与相邻作品分片、以及「没有导出」那个根的导出目录；别的缺文件照报，带上地址', async () => {
  const { consoleText, expected404, injected500 } = await harness()
  const at = (url: string, status = '404 (Not Found)') =>
    consoleText({ text: () => `Failed to load resource: the server responded with a status of ${status}`, location: () => ({ url }) })
  const [root, none] = ['http://127.0.0.1:5001', 'http://127.0.0.1:5002']
  const options = { noExport: none, listed: [`${root}/export/v1/suggestions/a5.jsonl`] }
  for (const path of ['suggestions/0c.jsonl', 'neighbors/ff.jsonl']) assert.equal(expected404(`(段) [error] ${at(`${root}/export/v1/${path}`)}`, options), true, path)
  const real = ['export/v1/suggestions/a5.jsonl', 'export/v1/works/0c.jsonl', 'export/v1/suggestions.json', 'export/v1/neighbors.json', 'export/v1/candidates.json', 'export/v1/manifest.json', 'main.js']
  for (const path of [...real, 'suggestions/0c.jsonl']) assert.equal(expected404(at(`${root}/${path}`), options), false, path)
  for (const path of ['manifest.json', 'suggestions.json', 'neighbors.json', 'candidates.json']) assert.equal(expected404(at(`${none}/export/v1/${path}`), options), true, path)
  assert.deepEqual([expected404(at(`${none}/export/v1/manifest.json`)), expected404(at(`${none}/main.js`), options)], [false, false])
  // 别的控制台消息不带地址、也不放过；状态码不是 404 的同样不放过
  assert.equal(consoleText({ text: () => 'boom', location: () => ({ url: 'x' }) }), 'boom')
  assert.equal(expected404('Uncaught Error: 404 http://127.0.0.1:5001/export/v1/neighbors/ff.jsonl', options), false)
  assert.equal(expected404(at(`${root}/export/v1/neighbors/ff.jsonl`, '500 (Boom)'), options), false)
  // 清掉故意注入的 500 时只看状态码，端口号里碰巧有 500 的不算
  assert.deepEqual([injected500(at(`${root}/export/v1/neighbors/ff.jsonl`, '500 (Boom)')), injected500(at(`${root}/export/v1/manifest.json`, '500 (Boom)')),
    injected500(at('http://127.0.0.1:50012/neighbors/ff.jsonl', '503 (Busy)'))], [true, false, false])
})
