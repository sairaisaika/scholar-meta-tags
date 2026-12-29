// 浏览器测试的台子：命令行参数、分段跑法（一段坏了不拖垮别的段，可用 --only 单跑）、夹具根与静态服务器、
// 开页面与等页面静下来的小工具、按属性找元素的选择器表。不管页面上核对什么——那在 e2e.mjs 的各段里。
// 这里的东西在引入时不起浏览器、不读构建目录：分段跑法（createRunner）可以脱开浏览器单独测（scripts/site-test.test.ts）。
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'

export const USAGE = `用法：pnpm site:test [--shots <目录>]        先导出、再构建、再跑这里的检查
      node site/test/e2e.mjs [--shots <目录>] [--only <段名>]…  只跑检查（要先 pnpm export && pnpm site:build）
  用无界面浏览器打开 site/dist 里构建好的页面逐条核对，全程离线；有一条不过退出码 1，页面还没构建退出码 2。
  检查分成若干段，每段自己开页面、自己走到起点：一段中途出错只算这一段红，其余照常跑，结尾列出失败的段名。
  整套跑完还要对一遍检查的名字清单（site/test/e2e.checks.json）：少了一条、多了一条都算不过。
  --shots <目录>  把几张截图存到这个目录
  --only <段名>   只跑点名的那一段（段名整个写上，带空格要加引号；要跑几段就写几次）；段名不认识退出码 2
  --list          只列出有哪些段，不起浏览器
  --update-checks 整套都过之后，把检查的名字清单重写成这一次跑到的（有意增删检查时用）
  --help          只打印这段用法，什么都不做
  读的环境变量：PW_CHROMIUM（浏览器可执行文件的路径；不设就用 playwright 自带的）`

/** 命令行参数。不认识的参数原样忽略（与原先一致）。`--only` 后面没跟段名：记成一个空的段名，开跑前按不认识的段名退出（不悄悄跑整套）。 */
export function parseArgs(argv) {
  const only = []
  let shots = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--shots') shots = argv[++i] ?? null
    else if (argv[i] === '--only') only.push(argv[++i] ?? '')
  }
  return {
    help: argv.includes('--help') || argv.includes('-h'),
    list: argv.includes('--list'),
    updateChecks: argv.includes('--update-checks'),
    shots,
    only: only.length > 0 ? only : null,
  }
}

// ── 分段跑法 ──────────────────────────────────────────────────────────────────

/**
 * 登记段、逐段跑、记下每条检查属于哪一段。
 * 一段里抛了错：记一条「<段名>: ran to the end」的失败，接着跑下一段。`always` 的段（收尾的总检查）带 --only 时也跑。
 */
export function createRunner({ log = console.log } = {}) {
  const segments = []
  const results = []
  let current = null
  const check = (name, ok, detail = '') => {
    results.push({ segment: current, name, ok, detail })
    log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  }
  const segment = (name, run, options = {}) => {
    if (segments.some((x) => x.name === name)) throw new Error(`段名重复：${name}`)
    segments.push({ name, run, always: options.always === true })
  }
  const names = () => segments.map((x) => x.name)
  /** --only 里不认识的段名 */
  const unknown = (only) => (only ?? []).filter((name) => !segments.some((x) => x.name === name))
  const chosen = (only) => segments.filter((x) => only === null || only === undefined || x.always || only.includes(x.name))
  /** 逐段跑。`open(段名)` 给这一段一个自己的台面（带 close）；台面开不起来也只算这一段红。 */
  const run = async (open, only = null) => {
    const ran = []
    for (const seg of chosen(only)) {
      current = seg.name
      ran.push(seg.name)
      let s = null
      try {
        s = await open(seg.name)
        await seg.run(s)
      } catch (e) {
        check(`${seg.name}: ran to the end`, false, String(e?.message ?? e).split('\n')[0])
      }
      if (s) await s.close().catch(() => {})
    }
    current = null
    return ran
  }
  const failedSegments = () => [...new Set(results.filter((r) => !r.ok).map((r) => r.segment))]
  /** 这一次跑到的名字清单：段名 → 检查名（按跑到的先后） */
  const checkNames = (ran) => Object.fromEntries(ran.map((name) => [name, results.filter((r) => r.segment === name).map((r) => r.name)]))
  /** 结尾的两行：失败的段名（有才印）、通过数 */
  const report = () => {
    const failed = failedSegments()
    return [
      ...(failed.length > 0 ? [`失败的段：${failed.join('、')}（单跑一段：node site/test/e2e.mjs --only "<段名>"）`] : []),
      `\n${results.filter((r) => r.ok).length}/${results.length} checks passed`,
    ]
  }
  return { segment, check, run, names, unknown, results, failedSegments, checkNames, report }
}

/**
 * 跑到的检查名与登记的清单对一遍：登记了没跑到（悄悄跳过了）、跑到了没登记（新加的没登记，或是「ran to the end」这类只在出错时才有的），都报出来。
 * `full` 为假（带 --only）时只对跑到的那几段；为真时登记了的段一个都不能少。
 */
export function checkNameProblems(baseline, actual, full) {
  const problems = []
  for (const [seg, names] of Object.entries(actual)) {
    const want = baseline[seg]
    if (!want) { problems.push(`段「${seg}」不在名字清单里`); continue }
    for (const name of want) if (!names.includes(name)) problems.push(`段「${seg}」少了一条检查：${name}`)
    for (const name of names) if (!want.includes(name)) problems.push(`段「${seg}」多了一条清单里没有的检查：${name}`)
    const repeated = names.filter((name, i) => names.indexOf(name) !== i)
    for (const name of new Set(repeated)) problems.push(`段「${seg}」里同一个名字的检查跑了不止一次：${name}`)
  }
  if (full) for (const seg of Object.keys(baseline)) if (!(seg in actual)) problems.push(`名字清单里的段「${seg}」没有跑`)
  return problems
}

// ── 夹具：三个根（空导出 / 夹具导出 / 没有导出），外加构建好的那一份真实导出 ──────────

const dec = (o) => ({ work_id: 'doi:10.1234/fixture-a', subject: 'x', kind: 'tag', state: 'pending', decided_by: 'contributor', support: { contributor: { add: 1, remove: 0 } }, quorum: null, verification: null, re_extractions: 0, effective_id: 'a_1', value: null, issues: [], last_changed: '2026-10-01T00:00:00Z', reasons: [], ...o })
const quorum = (add, remove) => ({ n: add + remove, add, remove, unsure: 0, challengers: 0, challenged: false, share: add / (add + remove), ci_low: 0.65, ci_high: 1, z: 1.2816, threshold: 0.5, confidence: 0.8, min_independent: 2 })
const row = (id, outcome, value, lo, hi, n, p) => ({ row_id: id, input: { kind: 'row', context: { row_id: id, outcome, comparison: 'placebo', population: 'children', timepoint: '8 weeks', unit: 'participant', analysis: 'as_reported', locator: 'Table 2', kind: 'continuous' }, effect: { metric: 'smd', value, ci_low: lo, ci_high: hi, n, p_value: p, higher_is_better: false }, direction: 'favours' }, concept_ids: { outcome: 'c:outcome/adhd-symptoms', comparison: 'c:comparison/placebo', population: 'c:population/children', timepoint: 'c:timepoint/8-weeks' }, decision: dec({ subject: `row:${id}`, kind: 'row', state: 'accepted', quorum: quorum(2, 0), verification: 'double', re_extractions: 1, value: null }) })
const work = (key, wid, title, year, rows) => ({
  work_id: key, aliases: [wid],
  card: { id: wid, doi: key.slice(4), pmid: null, title, year, authors: ['A One', 'B Two', 'C Three', 'D Four'], venue: { id: 'S1', name: 'Journal of Fixtures', type: 'journal', is_oa: true, issn_l: null, publisher: null }, publication_type: 'article', topics: [{ id: 'openalex:T1', display_name: 'Attention Deficit Disorders' }], keywords: ['Methylphenidate', 'Children'], mesh: ['Methylphenidate'], abstract: null, language: 'en', cited_by_count: 12, is_open_access: true, oa_url: 'https://example.org/oa', is_retracted: false },
  tags: [
    { tag_key: 'adhd', label: 'ADHD', state: 'present', decided_by: 'contributor', support: { contributor: { add: 3, remove: 0 } }, last_changed: '2026-10-01T00:00:00Z', request_id: null, quorum: quorum(3, 0) },
    { tag_key: 'sleep', label: 'sleep', state: 'disputed', decided_by: 'contributor', support: { contributor: { add: 2, remove: 2 } }, last_changed: '2026-10-01T00:00:00Z', request_id: null },
  ],
  pending: [{ subject: 'tag:stimulants', decision: dec({ work_id: key, subject: 'tag:stimulants', kind: 'tag', state: 'pending', value: 'stimulants', quorum: quorum(1, 0) }) }],
  facets: { design: { value: 'rct', decision: dec({ work_id: key, subject: 'facet:design', kind: 'facet', state: 'accepted', value: 'rct', quorum: quorum(2, 0) }), locators: ['Methods para 1'] } },
  rows, unsure: 1, updated_at: '2026-10-02T00:00:00Z',
})
const works = [
  work('doi:10.1234/fixture-a', 'openalex:W1', 'A fixture trial of thing X in children', 2021, [row('o1', 'ADHD-RS total score', -0.42, -0.71, -0.13, 212, 0.004)]),
  work('doi:10.1234/fixture-b', 'openalex:W2', 'Second fixture trial of thing X', 2022, [row('o1', 'ADHD symptom severity', -0.3, -0.6, 0.0, 150, 0.05)]),
]
/** 夹具根里两篇作品的那一片（有的段要拿它造一份被截断的回应） */
export const shard = works.map((w) => JSON.stringify(w)).join('\n') + '\n'
// 只有一篇的分片：整片恰好是一个合法的 JSON 对象（线上多数分片如此），页面要把它当一行读
const loneWork = work('doi:10.1234/fixture-lone', 'openalex:W3', 'A lone fixture paper in its own shard', 2023, [])
// 只有这一篇带的标签：这一片没取到时，它的标签页不许说「还没有带这个标签的作品」
loneWork.tags.push({ tag_key: 'solo', label: 'Solo', state: 'present', decided_by: 'contributor', support: { contributor: { add: 2, remove: 0 } }, last_changed: '2026-10-01T00:00:00Z', request_id: null, quorum: quorum(2, 0) })
const loneShard = JSON.stringify(loneWork) + '\n'
const zero = { works: 0, assertions: 0, contributors: 0, accepted: 0, pending: 0, disputed: 0, frames: 0 }

/** 一篇作品的模型建议在旁路文件的哪一片（相对导出目录；夹具在这里写，e2e.mjs 读真实导出时也用它） */
export const suggestionShard = (workId) => `suggestions/${createHash('sha256').update(workId).digest('hex').slice(0, 2)}.jsonl`

/** 候选数字与两份旁路索引，一条都没有时的样子 */
const EMPTY_SIDE_FILES = {
  'candidates.json': { format: 1, models: [], counts: { works: 0, estimates: 0 }, works: {} },
  'suggestions.json': { counts: { works: 0, suggestions: 0, models: {} }, shards: [] },
  'neighbors.json': { format: 1, counts: { works: 0, with_two_groups: 0, with_core: 0, queued: 0 }, limit: 12, shards: [] },
}

/** 在临时目录里摆出三个根：构建好的页面各拷一份，导出换成夹具的 */
function makeRoots(dist, tmp) {
  const baseManifest = JSON.parse(readFileSync(join(dist, 'export', 'v1', 'manifest.json'), 'utf8'))
  const makeRoot = (name, manifest, shards) => {
    const root = join(tmp, name)
    cpSync(dist, root, { recursive: true })
    rmSync(join(root, 'export'), { recursive: true, force: true })
    if (manifest) {
      mkdirSync(join(root, 'export', 'v1', 'works'), { recursive: true })
      for (const [path, text] of Object.entries(shards)) writeFileSync(join(root, 'export', 'v1', path), text)
      writeFileSync(join(root, 'export', 'v1', 'manifest.json'), JSON.stringify(manifest, null, 2))
      for (const f of ['bindings.json', 'concepts.json', 'frames.json']) writeFileSync(join(root, 'export', 'v1', f), '[]')
      // 真实导出总会写这三份（空的也写）：夹具里缺了，页面就会真的取到 404，与「缺文件」分不开
      for (const [f, value] of Object.entries(EMPTY_SIDE_FILES)) writeFileSync(join(root, 'export', 'v1', f), JSON.stringify(value))
    }
    return root
  }
  const roots = {
    empty: makeRoot('empty', { ...baseManifest, shards: [], counts: zero }, {}),
    fixture: makeRoot('fixture', { ...baseManifest, shards: [{ path: 'works/ab.jsonl', bytes: shard.length, sha256: 'fixture', works: works.length }, { path: 'works/cd.jsonl', bytes: loneShard.length, sha256: 'fixture', works: 1 }], counts: { ...zero, works: works.length + 1, assertions: 9, contributors: 4 } }, { 'works/cd.jsonl': loneShard, 'works/ab.jsonl': shard }),
    nodata: makeRoot('nodata', null, {}),
  }
  // 夹具根里的模型建议旁路文件：一个贡献包模型给 fixture-a 打了两个标签（名片里没有这两个词，所以页面上出现就一定来自旁路文件）
  const dir = join(roots.fixture, 'export', 'v1')
  mkdirSync(join(dir, 'suggestions'), { recursive: true })
  const rowA = { work_id: 'doi:10.1234/fixture-a', models: [{ id: 'fixture-tagger', version: 'r1-abc', tags: [{ tag_key: 'neurofeedback', label: 'Neurofeedback', confidence: 0.9 }, { tag_key: 'twin study', label: 'Twin study', confidence: null }] }] }
  const rowText = JSON.stringify(rowA) + '\n'
  writeFileSync(join(dir, suggestionShard(rowA.work_id)), rowText)
  writeFileSync(join(dir, 'suggestions.json'), JSON.stringify({
    counts: { works: 1, suggestions: 2, models: { 'fixture-tagger': 2 } },
    shards: [{ path: suggestionShard(rowA.work_id), works: 1, suggestions: 2, sha256: createHash('sha256').update(rowText).digest('hex') }],
  }))
  return roots
}

// ── 极简静态服务器（每个根一个，系统分配端口） ──
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson' }
const serve = (root) => new Promise((ok) => {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0])
    let p = join(root, normalize(path === '/' ? '/index.html' : path))
    try {
      if ((await stat(p)).isDirectory()) p = join(p, 'index.html')
      const body = await readFile(p)
      res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' })
      res.end(body)
    } catch { res.writeHead(404); res.end('not found') }
  }).listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}` }))
})

/** 摆好四个根并各起一个服务器：empty / fixture / nodata 是夹具，real 是 site/dist 原样（本仓账本经 pnpm export 出来的那一份）。 */
export async function openRoots(dist) {
  const tmp = mkdtempSync(join(tmpdir(), 'smt-site-'))
  const roots = { ...makeRoots(dist, tmp), real: dist }
  const servers = {}
  const url = {}
  const listed = []
  for (const [name, root] of Object.entries(roots)) {
    servers[name] = await serve(root)
    url[name] = servers[name].url
    listed.push(...listedShards(url[name], root))
  }
  const close = () => {
    for (const s of Object.values(servers)) s.server.close()
    rmSync(tmp, { recursive: true, force: true })
  }
  return { tmp, url, listed, close }
}

// ── 浏览器与每段的台面 ──────────────────────────────────────────────────────────

/**
 * 每个页面在途的请求（Node 这一侧记）：settled 靠它知道「还在取」。
 * 页面只经台面开（page / faultPage / pageIn），开的时候登记；没登记过的页面拿去等会直接抛错，不当成「没有在途的请求」。
 */
const pending = new WeakMap()
function requestsOf(p, who) {
  const set = pending.get(p)
  if (!set) throw new Error(`${who}: 这个页面没有登记在途的请求——页面要经台面开（s.page / s.faultPage / s.pageIn），不要直接 context.newPage()`)
  return set
}
function watchRequests(p) {
  const set = new Set()
  pending.set(p, set)
  p.on('request', (r) => set.add(r))
  p.on('requestfinished', (r) => set.delete(r))
  p.on('requestfailed', (r) => set.delete(r))
}

/**
 * 起浏览器，返回「给一段开台面」的函数。每段一个新的浏览器上下文（草稿存在本地存储里，段与段之间不串）。
 * 台面上：page() 与 pageIn() 收全部控制台错误、警告与失败的请求；faultPage() 只收脚本异常——故意注入失败的段用它，
 * 注入的失败会让浏览器报「资源加载失败 / 请求中止」，那些不算脚本错误。
 */
const launchChromium = async () => {
  const { chromium } = await import('playwright')
  return chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
}
export async function openBrowser({ shots, consoleErrors, launch = launchChromium }) {
  const browser = await launch()
  if (shots) mkdirSync(shots, { recursive: true })
  const open = async (segmentName = null) => {
    const contexts = []
    // 记下的每条控制台消息前面带上是哪一段的页面出的：收尾的 console 检查不过时，看得出该单跑哪一段
    const from = segmentName === null ? '' : `(${segmentName}) `
    const context = async (options) => { const c = await browser.newContext(options); contexts.push(c); return c }
    let main = null
    const record = (p) => {
      p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`${from}[${m.type()}] ${consoleText(m)}`) })
      p.on('pageerror', (e) => consoleErrors.push(`${from}[pageerror] ${e.message}`))
      p.on('requestfailed', (r) => consoleErrors.push(`${from}[requestfailed] ${r.url()} ${r.failure()?.errorText}`))
    }
    const newPage = async () => {
      main ??= await context({ viewport: { width: 1200, height: 900 }, locale: 'zh-CN' })
      const p = await main.newPage()
      watchRequests(p)
      return p
    }
    return {
      browser,
      shots,
      context,
      /** 在自己另开的上下文（s.context）里开一页：同样登记在途的请求（settled / open 才等得到它），同样收控制台错误 */
      pageIn: async (c) => { const p = await c.newPage(); watchRequests(p); record(p); return p },
      page: async () => { const p = await newPage(); record(p); return p },
      faultPage: async ({ timeout } = {}) => {
        const p = await newPage()
        p.on('pageerror', (e) => consoleErrors.push(`${from}[pageerror] ${e.message}`))
        if (timeout) p.setDefaultTimeout(timeout)
        return p
      },
      shot: async (p, name) => { if (shots) await p.screenshot({ path: join(shots, name), fullPage: true }) },
      close: async () => { for (const c of contexts) await c.close().catch(() => {}) },
    }
  }
  return { open, close: () => browser.close() }
}

// ── 控制台里的 404 ──────────────────────────────────────────────────────────────

/** 一条控制台消息的文字；「资源没取到」的那种后面带上是哪个地址（浏览器只写状态码，不写地址） */
export const consoleText = (m) => (/^Failed to load resource/.test(m.text()) ? `${m.text()} ${m.location().url}` : m.text())

/** 故意注入的 500（只注在建议与相邻作品的分片上）造成的「资源加载失败」：状态码与地址都要对上——端口号里也可能有 500 */
export const injected500 = (message) =>
  /Failed to load resource: the server responded with a status of 500\b.*\/(suggestions|neighbors)\/[^/]+\.jsonl$/.test(message)

/** 一个站点根的两份旁路索引里列着的分片地址：列了就该在，取到 404 是真的缺 */
export const listedShards = (origin, root) => ['suggestions.json', 'neighbors.json'].flatMap((name) => {
  const file = join(root, 'export', 'v1', name)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).shards.map((s) => `${origin}/export/v1/${s.path}`) : []
})

/**
 * 这条消息是不是预期中的 404。只放过两种，别的缺文件照报：
 * 作品没有建议或相邻作品时，页面照样先去取它那一片（取了再对索引，见 site/src/side-file.ts）——索引里列着的（`listed`）不算；
 * 「没有导出」的那个根（`noExport`）里，导出目录下的文件本来就都不在。
 */
export const expected404 = (message, { noExport = null, listed = [] } = {}) => {
  const url = /Failed to load resource.*\b404\b.* (https?:\/\/\S+)$/.exec(message)?.[1]
  if (!url) return false
  if (noExport !== null && url.startsWith(`${noExport}/export/v1/`)) return true
  return /\/export\/v1\/(suggestions|neighbors)\/[0-9a-f]{2}\.jsonl$/.test(url) && !listed.includes(url)
}

// ── 页面上的小工具 ──────────────────────────────────────────────────────────────

export const text = async (p) => (await p.locator('body').innerText())
export const payloadOf = async (p) => JSON.parse(await p.locator('textarea.json').inputValue())

/**
 * 等页面静下来，不靠固定的毫秒数：没有在途的请求，过了两帧（取到之后的重画已经做完），
 * 作品页上没有「还在取」的占位（导出的 data-export-gap="loading"、旁路文件各节的「…」）。
 * 不能用在请求被故意挂住的页面上（在途数永远不归零）——那些段自己等具体的东西。
 */
export async function settled(p, { timeout = 15000 } = {}) {
  const requests = requestsOf(p, 'settled')
  const inFlight = () => requests.size
  const deadline = Date.now() + timeout
  for (;;) {
    while (inFlight() > 0) {
      if (Date.now() > deadline) throw new Error(`settled: 等了 ${timeout} 毫秒仍有在途的请求（${p.url()}）`)
      await p.waitForEvent('requestfinished', { timeout: 250 }).catch(() => {})
    }
    await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
    const busy = await p.evaluate(() => !!document.querySelector('[data-export-gap="loading"]') || [...document.querySelectorAll('[aria-live]')].some((e) => e.textContent === '…'))
    if (!busy && inFlight() === 0) return
    if (Date.now() > deadline) throw new Error(`settled: 等了 ${timeout} 毫秒页面仍在加载（${p.url()}）`)
  }
}

/**
 * 等到在途的请求只剩故意挂住的那些（地址合 `hung` 的），而且至少有一个：别的部分都已经取完、页面也处理完了。
 * 给「请求挂住」的段用——那里 settled 等不到头。
 */
export async function onlyInFlight(p, hung, { timeout = 15000 } = {}) {
  const deadline = Date.now() + timeout
  const requests = requestsOf(p, 'onlyInFlight')
  const urls = () => [...requests].map((r) => r.url())
  for (;;) {
    const now = urls()
    if (now.length > 0 && now.every(hung)) {
      // 让页面把刚取到的那些处理完，再看一眼：没有新的请求冒出来才算数
      await p.evaluate(() => 0)
      await p.evaluate(() => 0)
      const again = urls()
      if (again.length > 0 && again.every(hung)) return
    }
    if (Date.now() > deadline) throw new Error(`onlyInFlight: 等了 ${timeout} 毫秒，在途的请求还有 ${now.join(' ')}`)
    await p.waitForEvent('requestfinished', { timeout: 250 }).catch(() => {})
  }
}

/**
 * 换地址并等到新的一页画出来。同一个站点里只换 # 后面的部分不会重新加载，页面是在 hashchange 里重画的：
 * 先给旧的 <main> 做个记号，等到没有记号的 <main> 出现（重画会整个换掉它）。不等数据——要等数据用 open。
 */
export async function go(p, to) {
  if (p.url() !== to) await p.evaluate(() => document.querySelector('main')?.setAttribute('data-stale', '')).catch(() => {})
  await p.goto(to)
  await p.waitForSelector('main:not([data-stale])', { state: 'attached' })
}

/** 打开一页并等它静下来（导出与旁路文件都取完、画完） */
export async function open(p, to) {
  await go(p, to)
  await settled(p)
}

/** 切语言：两个语言按钮里没按下的那个就是另一种语言；等到 <html lang> 换过来 */
export async function setLocale(p, locale) {
  const lang = locale === 'zh' ? 'zh-CN' : 'en'
  if ((await p.getAttribute('html', 'lang')) !== lang) await p.click('.lang button[aria-pressed="false"]')
  await p.waitForSelector(`html[lang="${lang}"]`, { state: 'attached' })
}

/**
 * 按属性与结构找元素的选择器（页面上这些元素没有自己的 data-* 属性，只能靠类名与所在位置认；页面加了属性之后只改这张表）。
 * 不按界面文字、不按占位符找：改一句文案不该打断测试（scripts/site-test.test.ts 查）。
 */
export const SEL = {
  /** 结果行上的「复录」：投票那一组里唯一没有 aria-pressed 的按钮 */
  reextractStart: 'ul.said .votes > button.vote:not([aria-pressed])',
  /** 复录面板里的「比对」（相对 .reextract） */
  compare: 'button.primary',
  /** 复录面板里的「显示原值 / 藏起原值」（相对 .reextract） */
  peek: '[data-action="show-row-panel"]',
  /** 复录面板里的「取消」（相对 .reextract）：按钮那一行里既不是主按钮、也没有 data-action 的那个 */
  cancel: 'p.row > button:not(.primary):not([data-action])',
  /** 一组投票按钮里的「不认可」 */
  dispute: 'button[data-op="dispute"]',
  /** 研究设计的原文位置（选了设计才出现） */
  designLocator: '.locator input[required]',
  /** 结果行的原文位置：第三问里直接挂着的、不必填、也不是结局框的那个输入框 */
  rowLocator: 'fieldset.q > .field > input:not([required]):not([data-focus])',
  /** 夹具里那个模型给的建议标签（按给出的先后） */
  fixtureModelChip: 'button.chip.model[data-model="fixture-tagger"]',
}
