// 标注页的浏览器测试：三个根（空导出 / 夹具导出 / 没有导出），核对入口、DOI 流程、关于页、作品页表单、数字卡、
// 语言切换、盲复录、投票、标签页，并要求控制台没有脚本错误。全部离线：页面只读本机的静态文件，不连任何外部服务。
// 用法：pnpm site:test（先导出并构建页面）。可选 --shots <目录> 存截图；PW_CHROMIUM 指定浏览器可执行文件。
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(site, 'dist')
if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'export', 'v1', 'manifest.json'))) {
  console.error('先运行 pnpm export && pnpm site:build（需要 site/dist 与其中的 export/v1）')
  process.exit(2)
}
const shotsAt = process.argv.indexOf('--shots')
const SHOTS = shotsAt >= 0 ? process.argv[shotsAt + 1] : null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name), fullPage: true }) }

// ── 三个根 ──
const tmp = mkdtempSync(join(tmpdir(), 'smt-site-'))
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
  }
  return root
}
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
const shard = works.map((w) => JSON.stringify(w)).join('\n') + '\n'
// 只有一篇的分片：整片恰好是一个合法的 JSON 对象（线上多数分片如此），页面要把它当一行读
const loneWork = work('doi:10.1234/fixture-lone', 'openalex:W3', 'A lone fixture paper in its own shard', 2023, [])
// 只有这一篇带的标签：这一片没取到时，它的标签页不许说「还没有带这个标签的作品」
loneWork.tags.push({ tag_key: 'solo', label: 'Solo', state: 'present', decided_by: 'contributor', support: { contributor: { add: 2, remove: 0 } }, last_changed: '2026-10-01T00:00:00Z', request_id: null, quorum: quorum(2, 0) })
const loneShard = JSON.stringify(loneWork) + '\n'
const zero = { works: 0, assertions: 0, contributors: 0, accepted: 0, pending: 0, disputed: 0, frames: 0 }
const roots = {
  empty: makeRoot('empty', { ...baseManifest, shards: [], counts: zero }, {}),
  fixture: makeRoot('fixture', { ...baseManifest, shards: [{ path: 'works/ab.jsonl', bytes: shard.length, sha256: 'fixture', works: works.length }, { path: 'works/cd.jsonl', bytes: loneShard.length, sha256: 'fixture', works: 1 }], counts: { ...zero, works: works.length + 1, assertions: 9, contributors: 4 } }, { 'works/cd.jsonl': loneShard, 'works/ab.jsonl': shard }),
  nodata: makeRoot('nodata', null, {}),
}

// 夹具根里的模型建议旁路文件：一个贡献包模型给 fixture-a 打了两个标签（名片里没有这两个词，所以页面上出现就一定来自旁路文件）
const suggestionShard = (workId) => `suggestions/${createHash('sha256').update(workId).digest('hex').slice(0, 2)}.jsonl`
{
  const dir = join(roots.fixture, 'export', 'v1')
  mkdirSync(join(dir, 'suggestions'), { recursive: true })
  const rowA = { work_id: 'doi:10.1234/fixture-a', models: [{ id: 'fixture-tagger', version: 'r1-abc', tags: [{ tag_key: 'neurofeedback', label: 'Neurofeedback', confidence: 0.9 }, { tag_key: 'twin study', label: 'Twin study', confidence: null }] }] }
  writeFileSync(join(dir, suggestionShard(rowA.work_id)), JSON.stringify(rowA) + '\n')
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
const servers = {}
const url = {}
for (const [name, root] of Object.entries(roots)) { servers[name] = await serve(root); url[name] = servers[name].url }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`) }
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, locale: 'zh-CN' })
const page = await ctx.newPage()
const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`))
page.on('requestfailed', (r) => consoleErrors.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`))
const text = async () => (await page.locator('body').innerText())

// 1 空导出（0 篇作品）
await page.goto(`${url.empty}/#/`)
await page.waitForSelector('.shelf-card')
await sleep(300)
let t = await text()
check('home renders', t.includes('打样书架') && t.includes('从本地 PDF 找 DOI'))
check('home: empty export shelf', t.includes('导出里还没有作品'), t.match(/0 篇.*/)?.[0] ?? '')
await shot('01-home.png')
await page.fill('input[data-focus="entry"]', '10.1000/xyz123')
await page.click('button[data-focus="go"]')
await sleep(200)
t = await text()
check('home: DOI → ask OpenAlex button', await page.locator('button[data-focus="ask-openalex"]').isVisible() && t.includes('向 OpenAlex 查询') && t.includes('IP'))
await shot('02-home-doi.png')
await page.fill('input[data-focus="entry"]', 'A randomised trial of something')
await page.click('button[data-focus="go"]')
await sleep(200)
check('home: title → search candidates button', await page.locator('button[data-focus="search"]').isVisible())
// about
await page.goto(`${url.empty}/#/about`)
await sleep(300)
t = await text()
check('about renders policy', t.includes('裁决参数') && t.includes('threshold') && t.includes('min_disputers') && t.includes('单侧 90%'))
await shot('03-about.png')
// 作品页（无名片）
await page.goto(`${url.empty}/#/w/doi%3A10.1000%2Fxyz123`)
await sleep(300)
t = await text()
check('work (no card) renders three questions', t.includes('它讲什么') && t.includes('它是什么研究') && t.includes('主结局偏向哪边') && t.includes('没有名片'))
// @spec SMT-SITE-001
check('work: design not preselected', (await page.locator('input[name="design"]:checked').count()) === 0)
check('work: submit empty', t.includes('还没有可提交的内容'))
await page.fill('input[data-focus="newtag"]', 'Insomnia CBT')
await sleep(100)
t = await text()
check('work: tag normalised live', t.includes('归一为「insomnia cbt」'))
await page.keyboard.press('Enter')
await page.check('input#design-rct')
await sleep(100)
t = await text()
// @spec SMT-SITE-001
check('work: design needs locator issue', t.includes('选了研究设计就要写原文位置'))
await page.fill('input[required][placeholder*="Methods"]', 'Methods para 2')
await page.fill('input[data-focus="outcome"]', 'ISI')
await page.check('input#direction-favours')
await page.fill('input[placeholder="比如：Methods 第 2 段 · Table 1 · p. 3"]:not([required])', 'Table 3')
await sleep(150)
t = await text()
// @spec SMT-SITE-002
check('work: preview says pending first', t.includes('你这条先是「待定」') && t.includes('现在能画的最好的图'))
check('work: form has no issues', t.includes('没有问题'), t.match(/表单检查[\s\S]{0,200}/)?.[0]?.replace(/\n/g, ' | '))
const payload = JSON.parse(await page.locator('textarea.json').inputValue())
check('work: payload shape', payload.form === 'annotate/1' && payload.work_id === 'doi:10.1000/xyz123' && payload.items.length === 3 && payload.items.some((i) => i.kind === 'row' && i.payload.context.row_id === 'o1' && i.payload.direction === 'favours'), JSON.stringify(payload.items.map((i) => `${i.kind}/${i.op}/${i.subject}`)))
// 数字卡
await page.click('details.numbers summary')
await page.selectOption('details.numbers select', 'smd')
const nums = page.locator('details.numbers input[inputmode="decimal"]')
await nums.nth(0).fill('-0.5'); await nums.nth(1).fill('-0.9'); await nums.nth(2).fill('-0.1'); await nums.nth(3).fill('120'); await nums.nth(4).fill('0.01')
await page.check('input#hib-false')
const ctxInputs = page.locator('details.numbers .grid3').nth(1).locator('input')
await ctxInputs.nth(0).fill('placebo'); await ctxInputs.nth(2).fill('8 weeks')
await sleep(200)
t = await text()
const payload2 = JSON.parse(await page.locator('textarea.json').inputValue())
const rowItem = payload2.items.find((i) => i.kind === 'row')
check('work: numbers → effect in payload', rowItem?.payload.effect?.metric === 'smd' && rowItem.payload.effect.value === -0.5 && rowItem.payload.context.kind === 'continuous' && rowItem.payload.context.comparison === 'placebo')
check('work: frame preview appears', t.includes('哪个 frame 变了') && !t.includes('没有数字行'), t.match(/哪个 frame 变了[\s\S]{0,300}/)?.[0]?.replace(/\n/g, ' | '))
check('work: submit enabled', !(await page.locator('.submit button.primary').isDisabled()))
await shot('04-work-form.png')
// 英文
await page.click('.lang button:has-text("English")')
await sleep(200)
t = await text()
// @spec SMT-SITE-003
check('locale switch keeps draft', t.includes('Three questions') && t.includes('Insomnia CBT') && t.includes('Your submission starts as'))
await shot('05-work-en.png')
// 切换语言后整份草稿都在，不只是标签：要提交的内容逐字相同，单选、数字、结局都还填着，提交按钮没有被禁用
{
  const filled = async () => {
    const boxes = page.locator('details.numbers input[inputmode="decimal"]')
    const values = []
    for (let i = 0; i < 5; i++) values.push(await boxes.nth(i).inputValue())
    return {
      payload: await page.locator('textarea.json').inputValue(),
      numbers: values.join(','),
      outcome: await page.locator('input[data-focus="outcome"]').inputValue(),
      radios: [await page.isChecked('input#design-rct'), await page.isChecked('input#direction-favours'), await page.isChecked('input#hib-false')].join(','),
      blocked: await page.locator('.submit button.primary').isDisabled(),
    }
  }
  const expected = { payload: JSON.stringify(payload2, null, 2), numbers: '-0.5,-0.9,-0.1,120,0.01', outcome: 'ISI', radios: 'true,true,true', blocked: false }
  const english = await filled()
  // @spec SMT-SITE-003
  check('locale switch keeps the whole draft: payload identical, numbers, outcome and choices still filled, submit still enabled',
    JSON.stringify(english) === JSON.stringify(expected), `payloadSame=${english.payload === expected.payload} numbers=${english.numbers} outcome=${english.outcome} radios=${english.radios} blocked=${english.blocked}`)
  await page.click('.lang button:has-text("中文")'); await sleep(200)
  await page.click('.lang button:has-text("English")'); await sleep(200)
  const again = await filled()
  // @spec SMT-SITE-003
  check('locale switch back and forth leaves the draft unchanged', JSON.stringify(again) === JSON.stringify(expected), `payloadSame=${again.payload === expected.payload} numbers=${again.numbers}`)
}
await page.click('.lang button:has-text("中文")')

// 2 夹具导出
await page.goto(`${url.fixture}/#/`)
await sleep(400)
t = await text()
check('fixture: shelf lists works', t.includes('A fixture trial') && t.includes('ADHD'))
check('fixture: a single-line shard is read as one work', t.includes('A lone fixture paper in its own shard'))
await shot('06-home-fixture.png')
await page.goto(`${url.fixture}/#/w/doi%3A10.1234%2Ffixture-a`)
await sleep(400)
t = await text()
check('fixture work: card + status', t.includes('Journal of Fixtures') && t.includes('这篇现在被说成什么') && t.includes('ADHD') && t.includes('争议') && t.includes('待定') && t.includes('Table 2'))
check('fixture work: model suggestions separate', t.includes('建议 · 模型') && t.includes('Attention Deficit Disorders'))
// 账本里的模型建议：来自导出的旁路文件，标明不计票；不进「这篇现在被说成什么」，点一下只填输入框
const ledger = page.locator('.ledger-suggestions')
const ledgerText = await ledger.innerText()
// @spec SMT-SITE-004
check('fixture work: ledger model suggestions shown as not counted', t.includes('模型建议 · 不计票') && ledgerText.includes('fixture-tagger') && ledgerText.includes('r1-abc') && ledgerText.includes('不计票') && ledgerText.includes('Neurofeedback') && ledgerText.includes('90%') && ledgerText.includes('Twin study'), ledgerText.replace(/\n/g, ' | '))
const saidBefore = await page.locator('ul.said').first().innerText()
// @spec SMT-SITE-004
check('fixture work: model suggestions are not statements', !saidBefore.includes('Neurofeedback') && !saidBefore.includes('Twin study') && (await page.locator('ul.newtags li').count()) === 0)
await ledger.locator('button.chip.model:has-text("Neurofeedback")').click()
await sleep(100)
// @spec SMT-SITE-004
check('fixture work: clicking a model suggestion only fills the box', (await page.locator('input[data-focus="newtag"]').inputValue()) === 'Neurofeedback' && (await page.locator('ul.newtags li').count()) === 0 && (await page.locator('ul.said').first().innerText()) === saidBefore)
await page.fill('input[data-focus="newtag"]', '')
await shot('07a-work-model-suggestions.png')
// 盲复录
await page.click('ul.said button:has-text("复录")')
await sleep(100)
t = await text()
// @spec SMT-SITE-006
check('re-extract: original hidden by default', t.includes('盲复录第 o1 行') && !t.includes('你看过原值'))
const re = page.locator('.reextract')
await re.locator('select').nth(0).selectOption('smd')
const rin = re.locator('input[inputmode="decimal"]')
await rin.nth(0).fill('-0.42'); await rin.nth(1).fill('-0.71'); await rin.nth(2).fill('-0.13'); await rin.nth(3).fill('212'); await rin.nth(4).fill('0.004')
await re.locator('select').nth(1).selectOption('false')
await re.locator('select').nth(2).selectOption('favours')
await re.locator('button:has-text("比对")').click()
await sleep(150)
t = await text()
check('re-extract: match → endorse', t.includes('一致：将作为「认可」提交'))
let p3 = JSON.parse(await page.locator('textarea.json').inputValue())
let rev = p3.items.find((i) => i.kind === 'review')
// @spec SMT-SITE-006
check('re-extract payload', rev?.op === 'endorse' && rev.payload.re_extraction?.effect?.value === -0.42 && rev.payload.peeked === false, JSON.stringify(rev))
await rin.nth(0).fill('-0.5')
await re.locator('button:has-text("显示原值")').click()
await re.locator('button:has-text("比对")').click()
await sleep(150)
t = await text()
p3 = JSON.parse(await page.locator('textarea.json').inputValue())
rev = p3.items.find((i) => i.kind === 'review')
// @spec SMT-SITE-006
check('re-extract: mismatch + peeked → dispute', t.includes('不一致') && t.includes('你看过原值') && rev?.op === 'dispute' && rev.payload.peeked === true && rev.payload.reason.includes('value'), rev?.payload.reason)
// 投票
await page.locator('ul.said li').first().locator('button:has-text("不认可")').click()
await sleep(100)
t = await text()
check('vote dispute needs reason', t.includes('不认可的理由'))
await shot('07-work-fixture.png')
// 标签页
await page.goto(`${url.fixture}/#/t/adhd`)
await sleep(300)
t = await text()
check('tag page', t.includes('标签「ADHD」') && t.includes('3 篇作品') && t.includes('现在能画的最好的图') && t.includes('frame'), t.match(/这批作品能画到哪一级[\s\S]{0,300}/)?.[0]?.replace(/\n/g, ' | '))
await shot('08-tag.png')

// 真实导出（本仓账本经 pnpm export 出来的那一份）：旁路文件里的第一篇，作品页上要看得到它的模型建议
{
  const real = join(dist, 'export', 'v1')
  const index = existsSync(join(real, 'suggestions.json')) ? JSON.parse(readFileSync(join(real, 'suggestions.json'), 'utf8')) : null
  check('real export: suggestions.json present', index !== null && Array.isArray(index.shards))
  // 本仓的账本里一直有模型建议（样本脚本与贡献包）：这里为空就是导出坏了，不许悄悄跳过
  check('real export: has model suggestions', !!index && index.shards.length > 0 && index.counts.suggestions > 0)
  if (index && index.shards.length > 0) {
    const first = JSON.parse(readFileSync(join(real, index.shards[0].path), 'utf8').split('\n')[0])
    const realRoot = await serve(dist)
    servers.real = realRoot
    await page.goto(`${realRoot.url}/#/w/${encodeURIComponent(first.work_id)}`)
    await page.waitForSelector('.ledger-suggestions button.chip.model')
    await sleep(400)
    const lt = await page.locator('.ledger-suggestions').innerText()
    // 这一篇的名片也要读得到：线上多数分片只有一行，整片恰好是一个合法的 JSON 对象，不能被当成「不是数组」丢掉
    const manifest = JSON.parse(readFileSync(join(real, 'manifest.json'), 'utf8'))
    const single = manifest.shards.find((sh) => sh.works === 1)
    const exported = manifest.shards.flatMap((sh) => readFileSync(join(real, sh.path), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    const mine = exported.find((w) => w.work_id === first.work_id)
    if (mine?.card?.title) {
      // 名片在另一个分片里，与模型建议各取各的：等到标题出现为止，不靠固定的等待时间（机器忙的时候 400 毫秒不够，这条会偶发失败）
      await page.waitForFunction((title) => document.body.innerText.includes(title), mine.card.title.slice(0, 40), { timeout: 15000 }).catch(() => {})
      check('real export: card of that work is loaded', (await text()).includes(mine.card.title.slice(0, 40)), mine.card.title.slice(0, 60))
    }
    if (single) {
      const lone = JSON.parse(readFileSync(join(real, single.path), 'utf8').split('\n')[0])
      await page.goto(`${realRoot.url}/#/w/${encodeURIComponent(lone.work_id)}`)
      await sleep(400)
      check('real export: a single-line shard is read as one work', !!lone.card?.title && (await text()).includes(lone.card.title.slice(0, 40)) && !(await text()).includes('没有名片'), single.path)
    }
    check('real export: work page shows ledger model suggestions', first.models.every((mo) => lt.includes(mo.id)) && lt.includes(first.models[0].tags[0].label) && lt.includes('不计票'), `${first.work_id} · ${first.models.map((mo) => mo.id).join(', ')}`)
  }
  // 研究框架与同议题（neighbors 旁路文件）：挑一篇有核心邻居的
  const nIndex = existsSync(join(real, 'neighbors.json')) ? JSON.parse(readFileSync(join(real, 'neighbors.json'), 'utf8')) : null
  check('real export: neighbors.json present', !!nIndex && Array.isArray(nIndex.shards) && nIndex.counts.works > 0)
  check('real export: the export has works with core neighbours (otherwise the checks below would be skipped)', !!nIndex && nIndex.counts.with_core > 0)
  if (nIndex && nIndex.counts.with_core > 0) {
    const rows = nIndex.shards.flatMap((sh) => readFileSync(join(real, sh.path), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    // 打标签器建议的（账本里有）与只来自名片关键词的（账本里没有）都要有：两种按钮都测得到
    const ledgerKeysOf = (workId) => {
      const f = join(real, 'suggestions', createHash('sha256').update(workId).digest('hex').slice(0, 2) + '.jsonl')
      const sugRows = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
      return new Set((sugRows.find((r) => r.work_id === workId)?.models ?? []).flatMap((m) => m.tags.map((x) => x.tag_key)))
    }
    const withCore = rows.find((r) => {
      if (!(r.counts.core > 0 && r.neighbors.some((x) => x.r === 'core'))) return false
      const vals = Object.values(r.seed.slots).flat().filter((v) => v.source === 'model')
      const keys = ledgerKeysOf(r.work_id)
      return vals.some((v) => keys.has(v.key)) && vals.some((v) => !keys.has(v.key))
    })
    check('real export: some work has core neighbours and model-suggested groups', !!withCore)
    if (withCore) {
      await page.goto(`${servers.real.url}/#/w/${encodeURIComponent(withCore.work_id)}`)
      await page.waitForSelector('.frames .frame-group')
      await sleep(300)
      const ft = await page.locator('.frames').innerText()
      // @spec SMT-SITE-010
      check('frames: four groups are shown', (await page.locator('.frames .frame-group').count()) === 4 && ['研究对象', '干预 / 暴露', '对照', '结局'].every((g) => ft.includes(g)), ft.slice(0, 120))
      check('frames: model suggestions are dashed and marked as not votes', (await page.locator('.frames .chip.frame-model').count()) > 0 && (await page.locator('.frames .chip.frame-model').first().getAttribute('title')).includes('不计票'))
      const core = withCore.neighbors.find((x) => x.r === 'core')
      // @spec SMT-SITE-010
      check('frames: core neighbours are listed with per-group explanation and link to their pages', ft.includes('核心') && (!core.t || ft.includes(core.t.slice(0, 30))) && (await page.locator(`.frames a[href="#/w/${encodeURIComponent(core.w)}"]`).count()) > 0, core.w)
      // @spec SMT-SITE-010
      check('frames: page says grouping never pools numbers', ft.includes('不把数字合起来'))
      // 按组投票：按导出里已知的标签挑芯片——打标签器建议的（账本里有）给认可 / 不认可 / 不确定；只来自名片关键词的给「认可并提出」
      const countOf = async () => Number(((await page.locator('h3 small').allInnerTexts()).join(' ').match(/(\d+)\s*(条断言|assertions)/) ?? [])[1] ?? 0)
      const ledgerKeys = ledgerKeysOf(withCore.work_id)
      const modelVals = Object.values(withCore.seed.slots).flat().filter((v) => v.source === 'model')
      const taggerKey = modelVals.find((v) => ledgerKeys.has(v.key))?.key
      const keywordKey = modelVals.find((v) => !ledgerKeys.has(v.key))?.key
      check('frames: the chosen work has both a tagger suggestion and a keyword-only suggestion', !!taggerKey && !!keywordKey, `${taggerKey} / ${keywordKey}`)
      const tChip = page.locator(`.frames .frame-chip[data-key="${taggerKey}"]`)
      const kChip = page.locator(`.frames .frame-chip[data-key="${keywordKey}"]`)
      check('frames: a tagger suggestion gets agree / disagree / unsure; a keyword-only one gets only "agree and propose"',
        (await tChip.getAttribute('data-action')) === 'vote' && (await tChip.locator('button.vote').count()) === 3 && (await kChip.getAttribute('data-action')) === 'propose' && (await kChip.locator('button.vote').count()) === 1)
      const before0 = await countOf()
      await tChip.locator('button[data-op="endorse"]').click()
      await sleep(150)
      check('frames: ✓ on a tagger suggestion adds exactly one endorsement to the draft', (await tChip.locator('button[data-op="endorse"]').getAttribute('aria-pressed')) === 'true' && (await countOf()) === before0 + 1, `${before0} → ${await countOf()}`)
      await tChip.locator('button[data-op="dispute"]').click()
      await sleep(150)
      // @spec SMT-SITE-005
      check('frames: ✗ replaces the endorsement (still one vote) and asks for a reason that blocks submit until written',
        (await countOf()) === before0 + 1 && (await tChip.locator('input.reason').count()) === 1 && (await text()).includes('不认可的理由'))
      // 提示之外，提交按钮真的被禁用：没写理由禁用、九个字仍禁用、十个字放行、清空后又禁用
      {
        const submit = page.locator('.submit button.primary')
        const reasonBox = tChip.locator('input.reason')
        const empty = await submit.isDisabled()
        await reasonBox.fill('123456789'); await sleep(200)
        const nine = await submit.isDisabled()
        await reasonBox.fill('1234567890'); await sleep(200)
        const ten = await submit.isDisabled()
        const sent = JSON.parse(await page.locator('textarea.json').inputValue()).items.find((i) => i.op === 'dispute')?.payload?.reason
        await reasonBox.fill(''); await sleep(200)
        const cleared = await submit.isDisabled()
        // @spec SMT-SITE-005
        check('frames: a dispute keeps the submit button disabled until the reason has ten characters',
          empty === true && nine === true && ten === false && cleared === true && sent === '1234567890', `empty=${empty} nine=${nine} ten=${ten} cleared=${cleared} reason=${sent}`)
      }
      await tChip.locator('button[data-op="dispute"]').click()
      await sleep(150)
      // @spec SMT-SITE-005
      check('frames: pressing the same button again withdraws the vote', (await countOf()) === before0)
      await kChip.locator('button.vote').click()
      await sleep(150)
      const newTags1 = await page.locator('ul.newtags').innerText()
      check('frames: "agree and propose" puts the keyword-only suggestion into the new tags', (await kChip.locator('button.vote').getAttribute('aria-pressed')) === 'true' && newTags1.length > 0)
      await kChip.locator('button.vote').click()
      await sleep(150)
      check('frames: pressing "agree and propose" again takes it back out', (await kChip.locator('button.vote').getAttribute('aria-pressed')) === 'false' && !(await page.locator('ul.newtags').innerText()).includes(newTags1.split('·')[0].trim()))
    }
    // 社区已确认的标签在分组区与右侧各有一组按钮：点一处，两处一起变；理由同步；只算一票
    const communityRow = rows.find((r) => Object.values(r.seed.slots).flat().some((v) => v.source === 'community'))
    check('real export: some work has a community-confirmed tag in its groups', !!communityRow)
    if (communityRow) {
      const key = Object.values(communityRow.seed.slots).flat().find((v) => v.source === 'community').key
      await page.goto(`${servers.real.url}/#/w/${encodeURIComponent(communityRow.work_id)}`)
      await page.waitForSelector(`.frames .frame-chip[data-key="${key}"] .votes`)
      await sleep(200)
      const left = page.locator(`.frames .frame-chip[data-key="${key}"]`)
      const right = page.locator(`.status-card [role="group"][aria-label="tag:${key}"]`)
      const countOf = async () => Number(((await page.locator('h3 small').allInnerTexts()).join(' ').match(/(\d+)\s*(条断言|assertions)/) ?? [])[1] ?? 0)
      const beforeVotes = await countOf()
      await left.locator('button[data-op="dispute"]').click()
      await sleep(150)
      await left.locator('input.reason').fill('the paper studies adults only')
      await sleep(150)
      check('frames: the same tag\'s buttons on the right redraw together, the reason is mirrored, and it is one vote',
        (await right.locator('button[data-op="dispute"]').getAttribute('aria-pressed')) === 'true' && (await right.locator('input.reason').inputValue()) === 'the paper studies adults only' && (await countOf()) === beforeVotes + 1)
      // 旁路文件这次没取成：如实说没取到，不说成「没有」
      const before = consoleErrors.length
      await page.route('**/neighbors/*.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
      // 挑一篇前面没打开过的（打开过的那片已经缓存，注入的 500 碰不到）
      const firstSuggested = index && index.shards.length > 0 ? JSON.parse(readFileSync(join(real, index.shards[0].path), 'utf8').split('\n')[0]).work_id : null
      const other = [...rows].reverse().find((r) => r.work_id !== withCore.work_id && r.work_id !== firstSuggested)
      await page.goto(`${servers.real.url}/#/w/${encodeURIComponent(other.work_id)}`)
      await sleep(400)
      const ftx = await page.locator('.frames').innerText()
      // @spec SMT-SITE-009
      check('frames: a failed shard fetch is not shown as none', ftx.includes('没取到') && !ftx.includes('还没有这一篇'), ftx.slice(0, 120))
      await page.unroute('**/neighbors/*.jsonl')
      const injected = consoleErrors.splice(before)
      consoleErrors.push(...injected.filter((e) => !/Failed to load resource.*500/.test(e)))
    }
    // 候选数字（模型从摘要读出、未经核对）与候选森林图：挑一篇核心组里有 ≥ 2 项研究、同结局同度量的
    const cand = existsSync(join(real, 'candidates.json')) ? JSON.parse(readFileSync(join(real, 'candidates.json'), 'utf8')) : null
    check('real export: candidates.json present', !!cand && cand.format === 1 && cand.counts.estimates > 0)
    const forestSeed = cand && rows.find((r) => {
      const mine = cand.works[r.work_id] ?? []
      const members = [r.work_id, ...r.neighbors.filter((x) => x.r === 'core').map((x) => x.w)]
      return mine.some((c) => c.outcome_id && members.filter((w) => (cand.works[w] ?? []).some((d) => d.outcome_id === c.outcome_id && d.metric === c.metric)).length >= 2)
    })
    check('real export: some work has a candidate forest plot with at least two studies', !!forestSeed)
    if (forestSeed) {
      const c0 = cand.works[forestSeed.work_id][0]
      await page.goto(`${servers.real.url}/#/w/${encodeURIComponent(forestSeed.work_id)}`)
      await page.waitForSelector('.candidates li.cand')
      await sleep(200)
      const ct = await page.locator('.candidates').innerText()
      // @spec SMT-SITE-007
      check('candidates: marked as read by a model from the abstract and not checked; numbers hidden by default',
        ct.includes('模型从摘要读出、未经核对') && (await page.locator('.candidates .cand-nums').allInnerTexts()).every((x) => x === '数字已藏起'), ct.slice(0, 160))
      check('candidates: forest plot is collapsed until opened', (await page.locator('.cand-forests').getAttribute('open')) === null)
      // 盲复录：照候选抄一遍 → 一致；把我抄的填进表单
      const li = page.locator('.candidates li.cand').first()
      await li.locator('button[data-action="reextract"]').click()
      await sleep(100)
      await li.locator('select').first().selectOption(c0.metric)
      for (const k of ['value', 'ci_low', 'ci_high', 'n', 'p_value']) if (c0[k] !== null) await li.locator(`input[data-field="${k}"]`).fill(String(c0[k]))
      const sels = li.locator('select')
      if (c0.higher_is_better !== null) await sels.nth(1).selectOption(String(c0.higher_is_better))
      if (c0.direction) await sels.nth(2).selectOption(c0.direction)
      await li.locator('button[data-action="compare"]').click()
      await sleep(150)
      // @spec SMT-SITE-007
      check('candidates: a blind copy that agrees is reported as matching, without showing the model\'s numbers', (await li.locator('[data-result]').getAttribute('data-result')) === 'match' && (await li.locator('.cand-nums').innerText()) === '数字已藏起')
      await li.locator('button[data-action="fill"]').click()
      await sleep(300)
      check('candidates: "put my numbers into the form" fills the outcome and the numbers card', (await page.locator('input[data-focus="outcome"]').inputValue()) === (c0.outcome ?? '') && (await page.locator('details.numbers').getAttribute('open')) !== null)
      // 抄得不一样：只说哪些字段不同
      const li2 = page.locator('.candidates li.cand').first()
      await li2.locator('input[data-field="value"]').fill(String(c0.value + 1))
      check('candidates: editing a field withdraws the earlier comparison and "fill"', (await li2.locator('[data-result]').count()) === 0 && (await li2.locator('button[data-action="fill"]').count()) === 0)
      await li2.locator('button[data-action="compare"]').click()
      await sleep(150)
      // @spec SMT-SITE-007
      check('candidates: a differing copy names the differing fields only', (await li2.locator('[data-result]').getAttribute('data-result')) === 'diff' && (await li2.innerText()).includes('value'))
      await page.locator('.cand-forests summary').click()
      await sleep(200)
      const blocks = page.locator('.cand-forest-block')
      await page.locator('.candidates').screenshot({ path: SHOTS ? join(SHOTS, '10-candidates.png') : join(tmp, 'x.png') }).catch(() => {})
      const studies = Number(await blocks.first().getAttribute('data-studies'))
      // @spec SMT-SITE-008
      check('candidates: the forest plot has one row per study (≥ 2) and no pooled diamond', (await blocks.count()) > 0 && studies >= 2 && (await page.locator('.cand-forest polygon').count()) === 0 && (await blocks.first().locator('rect').count()) === studies, String(studies))
      // @spec SMT-SITE-008
      check('candidates: opening the forest plot marks the candidates as seen and withdraws "fill"', (await page.locator('.candidates').innerText()).includes('不再是盲的') && (await page.locator('.candidates button[data-action="fill"]').count()) === 0)
    }
  }
}
// 没有候选文件的根：如实说没有
await page.goto(`${url.fixture}/#/w/doi%3A10.1234%2Ffixture-a`)
await page.waitForSelector('.candidates')
await sleep(300)
check('candidates: a root without candidates.json says there are none', (await page.locator('.candidates').innerText()).includes('这一篇没有候选数字'))
// 旁路文件这次没取成（服务器错误）：如实说没取到，不说成「没有」
const beforeInjected = consoleErrors.length
await page.route('**/suggestions/*.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
await page.goto(`${url.fixture}/#/w/doi%3A10.1234%2Ffixture-b`)
await sleep(400)
const failedText = await page.locator('.ledger-suggestions').innerText()
// @spec SMT-SITE-009
check('suggestions fetch failure is not shown as none', failedText.includes('没取到') && !failedText.includes('没有给这篇'), failedText)
await page.unroute('**/suggestions/*.jsonl')
// 这一步的 500 是故意注入的：只把它造成的「资源加载失败」从控制台记录里拿掉，别的错误照样算
{
  const injected = consoleErrors.splice(beforeInjected)
  consoleErrors.push(...injected.filter((e) => !/Failed to load resource.*500/.test(e)))
}
// 没有旁路文件的根：如实说没有，不报错
await page.goto(`${url.empty}/#/w/doi%3A10.1000%2Fxyz123`)
await sleep(300)
check('work without suggestions says none', (await page.locator('.ledger-suggestions').innerText()).includes('账本里没有给这篇的模型建议'))

// 本地 PDF：真的让 pdfjs 读一份最小的 PDF（第一页写着 DOI），找到后填进输入框；文件不上传
{
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const stream = 'BT /F1 12 Tf 72 720 Td (A fixture trial. https://doi.org/10.1234/fixture-a) Tj ET'
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = pdf.length
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  await page.goto(`${url.fixture}/#/`)
  await page.waitForSelector('#pdf-file', { state: 'attached' })
  await page.setInputFiles('#pdf-file', { name: 'fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'latin1') })
  await page.waitForFunction(() => document.querySelector('input[data-focus="entry"]')?.value?.includes('10.1234'), null, { timeout: 15000 }).catch(() => {})
  check('pdf: the DOI on page one of a local PDF is found by pdfjs and put into the box', (await page.locator('input[data-focus="entry"]').inputValue()) === '10.1234/fixture-a', await page.locator('input[data-focus="entry"]').inputValue())
}

// 没取到 ≠ 没有：作品分片失败、加载中查找、请求挂住。每段用自己的页面（各自的拦截与假时钟互不影响）；
// 故意注入的失败会让浏览器报「资源加载失败 / 请求中止」，这些不算脚本错误，只收真正的脚本异常。
const faultPage = async () => {
  const p = await ctx.newPage()
  p.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`))
  return p
}
const LONE = 'doi:10.1234/fixture-lone'
const noticeText = async (p) => ((await p.locator('[data-export-notice]').count()) > 0 ? p.locator('[data-export-notice]').innerText() : '')
{
  // ① 一个作品分片回 500
  const p = await faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  let notice = await noticeText(p)
  let body = await p.locator('body').innerText()
  // @spec SMT-SITE-012
  check('partial export: home says the data is incomplete and names the part that failed; fetched works still show',
    notice.includes('数据不全') && notice.includes('works/cd.jsonl') && !notice.includes('works/ab.jsonl') && body.includes('A fixture trial') && !body.includes('A lone fixture paper'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.fill('input[data-focus="entry"]', LONE.slice(4))
  await p.click('button[data-focus="go"]')
  await sleep(200)
  let result = await p.locator('.result').innerText()
  // @spec SMT-SITE-012
  check('partial export: looking up a work from the failed part is not answered with "not here yet"', !result.includes('本站导出里还没有这篇的名片') && result.includes('数据不全'), result.replace(/\n/g, ' | '))
  await p.goto(`${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  await sleep(200)
  notice = await noticeText(p)
  const status = await p.locator('.status-card').innerText()
  const bib = await p.locator('.card.bib').innerText()
  // @spec SMT-SITE-012
  check('partial export: the page of a work from the failed part says it may be in the part that was not fetched, not "nobody has said anything"',
    notice.includes('works/cd.jsonl') && !status.includes('还没有人说过什么') && status.includes('没取到') && bib.includes('没取到'), `${status.replace(/\n/g, ' | ')} ‖ ${bib.replace(/\n/g, ' | ').slice(0, 160)}`)
  await p.goto(`${url.fixture}/#/t/solo`)
  await p.waitForSelector('.page.tag')
  await sleep(200)
  const tagText = await p.locator('.page.tag').innerText()
  // @spec SMT-SITE-012
  check('partial export: the page of a tag carried only by works in the failed part does not say "no work carries this tag"',
    !tagText.includes('导出里还没有带这个标签的作品') && tagText.includes('数据不全'), tagText.replace(/\n/g, ' | '))
  await p.click('.lang button:has-text("English")')
  await sleep(150)
  const noticeEn = await noticeText(p)
  await p.click('.lang button:has-text("中文")')
  await sleep(150)
  // @spec SMT-SITE-012
  check('partial export: the English notice names the part and the reason without full-width brackets',
    noticeEn.includes('works/cd.jsonl (request failed)') && !/[（）]/.test(noticeEn), noticeEn.replace(/\n/g, ' | '))
  await p.goto(`${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  await p.unroute('**/export/v1/works/cd.jsonl')
  if ((await p.locator('[data-action="retry-export"]').count()) > 0) await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.body.innerText.includes('A lone fixture paper'), null, { timeout: 5000 }).catch(() => {})
  // @spec SMT-SITE-012
  check('partial export: retry fetches the missing part; the notice goes away and the work shows', (await noticeText(p)) === '' && (await p.locator('.card.bib').innerText()).includes('A lone fixture paper'), await noticeText(p))
  await p.close()
}
{
  // ①b 清单里列着的分片，服务器回 404：同样是没取到，不是空片
  const p = await faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  const notice = await noticeText(p)
  // @spec SMT-SITE-012
  check('partial export: a shard listed in the manifest but answered with 404 counts as not fetched, and the notice says so',
    notice.includes('数据不全') && notice.includes('works/cd.jsonl') && notice.includes('清单里有、服务器上没有') && (await p.locator('.shelf-card').innerText()).includes('A fixture trial'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.close()
}
{
  // ①c 分片回 200，但内容不是数据（比如认证门户的网页），或正文被截断
  const p = await faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>captive portal</html>' }))
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  let notice = await noticeText(p)
  // @spec SMT-SITE-015
  check('garbled shard: a 200 answer that is not data is reported as incomplete data, naming the part and saying the content is wrong',
    notice.includes('数据不全') && notice.includes('works/cd.jsonl') && notice.includes('内容不对') && !notice.includes('works/ab.jsonl') && (await p.locator('.shelf-card').innerText()).includes('A fixture trial'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.unroute('**/export/v1/works/cd.jsonl')
  // 截断：第一篇完整，第二篇只剩半行
  await p.route('**/export/v1/works/ab.jsonl', (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: shard.slice(0, shard.indexOf('\n') + 40) }))
  await p.reload()
  await p.waitForSelector('ul.shelf li')
  notice = await noticeText(p)
  let shelfText = await p.locator('.shelf-card').innerText()
  // @spec SMT-SITE-015
  check('truncated shard: fewer works than the manifest says is reported; the works that could be read still show',
    notice.includes('works/ab.jsonl') && notice.includes('内容不对') && !notice.includes('works/cd.jsonl') && shelfText.includes('A fixture trial') && shelfText.includes('A lone fixture paper') && !shelfText.includes('Second fixture trial'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.unroute('**/export/v1/works/ab.jsonl')
  if ((await p.locator('[data-action="retry-export"]').count()) > 0) await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.body.innerText.includes('Second fixture trial'), null, { timeout: 5000 }).catch(() => {})
  // @spec SMT-SITE-015
  check('garbled shard: after a retry that gets the right content the notice goes away', (await noticeText(p)) === '' && (await p.locator('.shelf-card').innerText()).includes('Second fixture trial'), await noticeText(p))
  await p.close()
}
{
  // ①d 不知道这篇已有哪些结果行（它在没取到的那一片里）：不让提交新抄的结果行
  const p = await faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await p.goto(`${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  await sleep(200)
  await p.fill('input[data-focus="newtag"]', 'Row gate tag')
  await p.keyboard.press('Enter')
  await sleep(150)
  const tagOnly = (await p.locator('.submit button.primary').count()) === 1 && !(await p.locator('.submit button.primary').isDisabled())
  await p.fill('input[data-focus="outcome"]', 'ISI')
  await p.check('input#direction-favours')
  await p.fill('input[placeholder="比如：Methods 第 2 段 · Table 1 · p. 3"]:not([required])', 'Table 3')
  await sleep(150)
  const issuesText = await p.locator('.card.issues').innerText()
  // @spec SMT-SITE-017
  check('row gate: with the work in a part that was not fetched, a new result row is blocked (possible row-number clash) while a tag alone can be submitted',
    tagOnly && issuesText.includes('撞号') && issuesText.includes('再取一次') && (await p.locator('.submit button.primary').isDisabled()), `tagOnly=${tagOnly} ‖ ${issuesText.replace(/\n/g, ' | ')}`)
  await p.unroute('**/export/v1/works/cd.jsonl')
  await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.querySelector('.card.bib')?.textContent?.includes('A lone fixture paper'), null, { timeout: 5000 }).catch(() => {})
  await sleep(150)
  // @spec SMT-SITE-017
  check('row gate: once the export is complete the row can be submitted', !(await p.locator('.card.issues').innerText()).includes('撞号') && !(await p.locator('.submit button.primary').isDisabled()), (await p.locator('.card.issues').innerText()).replace(/\n/g, ' | '))
  // 整份导出没取到：提示不说「标注照常可用」
  await p.route('**/export/v1/manifest.json', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await p.goto(`${url.fixture}/#/`)
  await p.reload()
  await p.waitForSelector('[data-export-notice]', { timeout: 5000 }).catch(() => {})
  const failedNotice = await noticeText(p)
  // @spec SMT-SITE-017
  check('row gate: the "export not fetched" notice does not claim annotating works as usual; it limits the claim to tags and study design',
    failedNotice.includes('没取到') && !failedNotice.includes('标注照常可用') && failedNotice.includes('加标签'), failedNotice.replace(/\n/g, ' | ') || '(没有提示)')
  await p.close()
}
{
  // ② 导出还没到就查一篇导出里有的作品
  const p = await faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.1234/fixture-a')
  await p.click('button[data-focus="go"]')
  await sleep(200)
  const early = await p.locator('.result').innerText()
  // @spec SMT-SITE-013
  check('lookup while the export is loading says "loading", not "not here yet", and does not offer the external index',
    early.includes('加载') && !early.includes('本站导出里还没有这篇的名片') && (await p.locator('button[data-focus="ask-openalex"]').count()) === 0, early.replace(/\n/g, ' | '))
  release()
  await p.waitForSelector('ul.shelf li')
  await sleep(200)
  const late = await p.locator('.result').innerText()
  // @spec SMT-SITE-013
  check('lookup while loading: once the export arrives the answer appears without asking again, and the box keeps the query',
    late.includes('导出里已有这篇的名片') && (await p.locator('input[data-focus="entry"]').inputValue()) === '10.1234/fixture-a', late.replace(/\n/g, ' | ') || '(结果区是空的)')
  await p.close()
}
{
  // ②b 加载中查过之后改了输入框：加载完不把输入框改回去，也不替他接着查
  const p = await faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.1234/fixture-a')
  await p.click('button[data-focus="go"]')
  await sleep(150)
  await p.fill('input[data-focus="entry"]', 'something else entirely')
  release()
  await p.waitForSelector('ul.shelf li')
  await sleep(200)
  const boxAfter = await p.locator('input[data-focus="entry"]').inputValue()
  const resultAfter = await p.locator('.result').innerText()
  // @spec SMT-SITE-016
  check('lookup while loading, then the box is edited: the edit is kept and the earlier query is not answered',
    boxAfter === 'something else entirely' && !resultAfter.includes('导出里已有这篇的名片'), `box=${boxAfter} ‖ ${resultAfter.replace(/\n/g, ' | ')}`)
  await p.close()
}
{
  // ②c 加载中查过之后去了别的页面：加载完再回首页，输入框是空的，页面不自己查
  const p = await faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.9999/not-here')
  await p.click('button[data-focus="go"]')
  await sleep(150)
  await p.click('nav a[href="#/about"]')
  await sleep(150)
  release()
  await sleep(600)
  await p.click('nav a[href="#/"]')
  await p.waitForSelector('ul.shelf li')
  await sleep(200)
  const boxBack = await p.locator('input[data-focus="entry"]').inputValue()
  const resultBack = await p.locator('.result').innerText()
  // @spec SMT-SITE-016
  check('lookup while loading, then leaving home: coming back shows an empty box and no automatic answer',
    boxBack === '' && resultBack.trim() === '' && (await p.locator('button[data-focus="ask-openalex"]').count()) === 0, `box=${boxBack} ‖ ${resultBack.replace(/\n/g, ' | ')}`)
  await p.close()
}
{
  // ③ 请求挂住：假时钟拨过时限（真等太慢）。拦截里不回应＝一直挂着。
  const p = await faultPage()
  await p.clock.install()
  await p.route('**/export/v1/works/cd.jsonl', () => { /* 不回应 */ })
  await p.goto(`${url.fixture}/#/`)
  await p.waitForSelector('.shelf-card')
  await sleep(400)
  const waiting = await p.locator('.shelf-card').innerText()
  await p.clock.fastForward(10 * 60 * 1000)
  await p.waitForSelector('ul.shelf li', { timeout: 5000 }).catch(() => {})
  let notice = await noticeText(p)
  // @spec SMT-SITE-014
  check('hung shard: after the time limit the page stops saying "loading" and names the part that timed out; fetched works show',
    waiting.includes('加载中') && notice.includes('works/cd.jsonl') && notice.includes('超时') && (await p.locator('.shelf-card').innerText()).includes('A fixture trial'), `${waiting.replace(/\n/g, ' | ').slice(0, 60)} ‖ ${notice.replace(/\n/g, ' | ') || '(过了时限仍没有提示)'}`)
  await p.unroute('**/export/v1/works/cd.jsonl')
  // 整份导出（清单）挂住
  await p.route('**/export/v1/manifest.json', () => { /* 不回应 */ })
  await p.reload()
  await p.waitForSelector('.shelf-card')
  await sleep(300)
  await p.clock.fastForward(10 * 60 * 1000)
  await p.waitForSelector('[data-export-notice]', { timeout: 5000 }).catch(() => {})
  notice = await noticeText(p)
  const shelfText = await p.locator('.shelf-card').innerText()
  // @spec SMT-SITE-014
  check('hung manifest: after the time limit the page says "not fetched", not "no export published", and offers retry',
    notice.includes('没取到') && notice.includes('超时') && !shelfText.includes('加载中') && !shelfText.includes('本站还没有发布导出') && (await p.locator('[data-action="retry-export"]').count()) === 1, `${notice.replace(/\n/g, ' | ') || '(没有提示)'} ‖ ${shelfText.replace(/\n/g, ' | ').slice(0, 80)}`)
  await p.unroute('**/export/v1/manifest.json')
  const hadRetry = (await p.locator('[data-action="retry-export"]').count()) > 0
  if (hadRetry) await p.click('[data-action="retry-export"]')
  await p.waitForSelector('ul.shelf li', { timeout: 5000 }).catch(() => {})
  // @spec SMT-SITE-014
  check('hung manifest: retry loads the export', hadRetry && (await noticeText(p)) === '' && (await p.locator('.shelf-card').innerText()).includes('A fixture trial'))
  await p.close()
}

// 3 无导出
const errsBefore = consoleErrors.length
await page.goto(`${url.nodata}/#/`)
await sleep(400)
t = await text()
// @spec SMT-SITE-011
check('no export: empty shelf, no crash', t.includes('本站还没有发布导出'))
await shot('09-home-noexport.png')
const noexportErrs = consoleErrors.slice(errsBefore)

const realErrors = consoleErrors.filter((e) => !/Failed to load resource.*404/.test(e))
// @spec SMT-SITE-011
check('console: no script errors', realErrors.length === 0, realErrors.join(' || ').slice(0, 800))
console.log(`console messages: ${consoleErrors.length}; no-export root: ${noexportErrs.length}`)
await browser.close()
for (const s of Object.values(servers)) s.server.close()
rmSync(tmp, { recursive: true, force: true })
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`)
process.exit(results.every((r) => r.ok) ? 0 : 1)
