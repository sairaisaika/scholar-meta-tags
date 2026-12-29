// 页面结构快照（特征测试，只钉现状）：作品页四种情形、标签页、入口页、规则页的 DOM 结构——
// 标签名、id、类名、data-* 属性（含取值）、输入框与按钮的 type、子元素的先后；**不含文字**（文字另由 scripts/site-text.test.ts 钉）。
// 重构页面（拆文件、改写法）之后这份快照应当一个字不变；变了就是读者看到的结构变了。
// 数据是冻结夹具仓的导出（site/test/frozen-export.ts），与真实账本无关；页面本身用 site/dist 里构建好的那一份。
// 为了不随词表长短变：<select> 与 <datalist> 里的 <option> 只记「有」，不记个数；相邻、结构完全相同的兄弟元素并成一行并记个数。
// 表单行的 id 是随机的（f-xxxxxxx），记成 f-*。
// site/dist 要与源码同步：构建产物比它的任何一份输入旧（页面源码、样式、构建脚本、构建期注入的配置与词表、引擎包）就不比、直接退出 2——
// 否则改了页面没重新构建时，拿旧产物比出来的「相同」是假的。pnpm site:test 在浏览器检查之后接着跑这一条。
// 用法：pnpm site:build && node site/test/dom-shape.mjs [--update]
//   --update  确认结构是有意改的之后，重写 site/test/dom-shape.snap.json（提交里要说明改了什么）
//   --help    只打印这段用法
//   读的环境变量：PW_CHROMIUM（浏览器可执行文件的路径；不设就用 playwright 自带的）
// 退出码：0 一致；1 不一致或页面有脚本错误；2 页面还没构建，或构建产物比源码旧。
import { chromium } from 'playwright'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, relative } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { consoleText, expected404, listedShards } from './harness.mjs'

const here = dirname(fileURLToPath(import.meta.url))
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'))
  process.exit(0)
}
const UPDATE = process.argv.includes('--update')
const SNAP = join(here, 'dom-shape.snap.json')
const dist = join(here, '..', 'dist')
if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'main.js'))) {
  console.error('先运行 pnpm site:build（需要 site/dist）')
  process.exit(2)
}
// 构建的输入（site/build.ts 读的、打包进去的）：哪一份比 dist/main.js 新，产物就是旧的
const repo = join(here, '..', '..')
const INPUTS = ['site/src', 'site/build.ts', 'site/config.json', 'site/style.css', 'scripts/lib/shared-rules.ts', 'vocab', 'config/smt.config.json', 'node_modules/scholar-meta/package.json']
const filesUnder = (p) => (!existsSync(p) ? [] : statSync(p).isDirectory() ? readdirSync(p).flatMap((name) => filesUnder(join(p, name))) : [p])
const builtAt = statSync(join(dist, 'main.js')).mtimeMs
const newer = INPUTS.flatMap((p) => filesUnder(join(repo, p))).filter((f) => statSync(f).mtimeMs > builtAt).map((f) => relative(repo, f).split('\\').join('/')).sort()
if (newer.length > 0) {
  console.error(`site/dist 比源码旧（${newer.slice(0, 5).join('、')}${newer.length > 5 ? ` 等 ${newer.length} 个文件` : ''} 在上次构建之后改过）：先运行 pnpm site:build，再比页面结构`)
  process.exit(2)
}

// ── 根：构建好的页面 + 冻结夹具的导出 ──
const root = mkdtempSync(join(tmpdir(), 'smt-shape-'))
cpSync(dist, root, { recursive: true })
rmSync(join(root, 'export'), { recursive: true, force: true })
const made = spawnSync(process.execPath, ['--import', 'tsx', join(here, 'frozen-export.ts'), join(root, 'export', 'v1')], { cwd: join(here, '..', '..'), encoding: 'utf8' })
if (made.status !== 0) { console.error(`出不了冻结夹具的导出：\n${made.stderr}`); process.exit(1) }
const W = JSON.parse(made.stdout.trim().split('\n').pop())

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson' }
const server = createServer(async (req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0])
  let p = join(root, normalize(path === '/' ? '/index.html' : path))
  try {
    if ((await stat(p)).isDirectory()) p = join(p, 'index.html')
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' })
    res.end(await readFile(p))
  } catch { res.writeHead(404); res.end('not found') }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const url = `http://127.0.0.1:${server.address().port}`
const listed = listedShards(url, root)

/** 在页面里跑：#app 的结构，一行一个元素，缩进表示层级 */
const shapeOf = () => {
  const sig = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += `#${/^f-[a-z0-9]+$/.test(el.id) ? 'f-*' : el.id}`
    for (const c of [...el.classList].sort()) s += `.${c}`
    const type = el.getAttribute('type')
    if (type && (s.startsWith('input') || s.startsWith('button'))) s += `[type=${type}]`
    for (const a of [...el.attributes].filter((x) => x.name.startsWith('data-')).sort((x, y) => (x.name < y.name ? -1 : 1))) s += `[${a.name}=${JSON.stringify(a.value)}]`
    return s
  }
  const walk = (el, depth) => {
    const pad = '  '.repeat(depth)
    const tag = el.tagName.toLowerCase()
    if (tag === 'select' || tag === 'datalist') return [`${pad}${sig(el)}${el.children.length ? ' > option…' : ''}`]
    if (tag === 'svg') return [`${pad}${sig(el)}${el.children.length ? ' > …' : ''}`]
    const blocks = [...el.children].map((c) => walk(c, depth + 1))
    const out = [`${pad}${sig(el)}`]
    for (let i = 0; i < blocks.length;) {
      let n = 1
      while (i + n < blocks.length && blocks[i + n].join('\n') === blocks[i].join('\n')) n++
      const b = blocks[i]
      out.push(n > 1 ? `${b[0]}  ×${n}` : b[0], ...b.slice(1))
      i += n
    }
    return out
  }
  return walk(document.getElementById('app'), 0)
}

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, locale: 'zh-CN' })
const errors = []
/** 打开一个地址，等结构稳定（隔 250 毫秒取两次相同，最多等 10 秒）再取 */
async function capture(hash) {
  const page = await ctx.newPage()
  // 作品没有旁路分片时页面照样去取、得到 404（浏览器会在控制台记一笔）：与 e2e.mjs 同一条规则，只放过这一种
  page.on('console', (m) => { if (m.type() === 'error' && !expected404(consoleText(m), { listed })) errors.push(`${hash} [console] ${consoleText(m)}`) })
  page.on('pageerror', (e) => errors.push(`${hash} [pageerror] ${e.message}`))
  await page.goto(`${url}/${hash}`)
  await page.waitForLoadState('networkidle')
  let prev = ''
  let lines = []
  for (let i = 0; i < 40; i++) {
    lines = await page.evaluate(shapeOf)
    const now = lines.join('\n')
    if (now === prev && i >= 2) break
    prev = now
    // 固定等待（留着的原因）：这里就是在轮询——隔一会儿取一次结构，连着两次相同才算稳
    await sleep(250)
  }
  await page.close()
  return lines
}

const PAGES = {
  '作品页：有名片、标签、研究设计、结果行、模型建议、同议题、候选数字': `#/w/${encodeURIComponent(W.WA)}`,
  '作品页：只有名片，还没人表态': `#/w/${encodeURIComponent(W.WD)}`,
  '作品页：导出里没有名片的一篇': `#/w/${encodeURIComponent(W.WE)}`,
  '作品页：导出里根本没有的一篇': `#/w/${encodeURIComponent('doi:10.1000/not-in-export')}`,
  '标签页': '#/t/adhd',
  '入口页': '#/',
  '规则页': '#/about',
}
const actual = {}
for (const [name, hash] of Object.entries(PAGES)) actual[name] = await capture(hash)
// 再取一遍：两次不一样说明还有没稳定下来的块，这份快照就不可靠
const again = {}
for (const [name, hash] of Object.entries(PAGES)) again[name] = await capture(hash)
await browser.close()
server.close()
rmSync(root, { recursive: true, force: true })

let failed = false
for (const name of Object.keys(PAGES)) {
  if (actual[name].join('\n') !== again[name].join('\n')) { console.log(`FAIL ${name} — 连取两次结构不同（有块还没稳定）`); failed = true }
}
if (errors.length > 0) { console.log(`FAIL 页面有脚本错误：\n  ${errors.join('\n  ')}`); failed = true }
if (UPDATE && !failed) {
  writeFileSync(SNAP, `${JSON.stringify(actual, null, 1)}\n`)
  console.log(`已重写 ${SNAP}（${Object.values(actual).reduce((n, l) => n + l.length, 0)} 行）`)
  process.exit(0)
}
const expected = existsSync(SNAP) ? JSON.parse(readFileSync(SNAP, 'utf8')) : {}
for (const name of Object.keys(PAGES)) {
  const a = actual[name]
  const e = expected[name]
  if (!e) { console.log(`FAIL ${name} — 快照里没有这一页（确认后带 --update 重跑）`); failed = true; continue }
  const at = a.findIndex((l, i) => l !== e[i])
  if (at < 0 && a.length === e.length) { console.log(`PASS ${name}（${a.length} 个元素）`); continue }
  const i = at < 0 ? Math.min(a.length, e.length) : at
  console.log(`FAIL ${name} — 第 ${i + 1} 行起不同（现在 ${a.length} 行，快照 ${e.length} 行）\n  快照：${e[i] ?? '（没有了）'}\n  现在：${a[i] ?? '（没有了）'}`)
  failed = true
}
for (const name of Object.keys(expected)) if (!(name in PAGES)) { console.log(`FAIL 快照里多出一页：${name}`); failed = true }
console.log(failed ? '\n页面结构与快照不同。不是有意改结构，就是改坏了；有意的话带 --update 重跑并在提交里说明。' : `\n${Object.keys(PAGES).length} 页的结构与快照相同`)
process.exit(failed ? 1 : 0)
