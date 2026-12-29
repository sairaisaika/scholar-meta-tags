// 标注页的浏览器测试：三个根（空导出 / 夹具导出 / 没有导出），核对入口、DOI 流程、关于页、作品页表单、数字卡、
// 语言切换、盲复录（原值缺省不露）、投票、标签页、表单的几道拦截、窄屏不横向撑开、本地预览命令，并要求控制台没有脚本错误。全部离线：页面只读本机的静态文件，不连任何外部服务。
// 检查分成具名的段（segment），每段自己开页面、自己走到起点，一段出错不拖垮别的段；夹具、服务器、跑法与找元素的选择器表在 harness.mjs。
// 这个文件只管「每一段在页面上核对什么」。找元素按属性与结构，不按界面文字；等页面用 open / settled 或等具体的元素，不用固定的毫秒数（留下的每处写了原因）。
// 用法：pnpm site:test（先导出并构建页面）。可选 --shots <目录> 存截图、--only <段名> 单跑一段、--list 列出段名；PW_CHROMIUM 指定浏览器可执行文件。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { SEL, USAGE, checkNameProblems, createRunner, expected404, go, injected500, onlyInFlight, open, openBrowser, openRoots, parseArgs, payloadOf, setLocale, settled, shard, suggestionShard, text } from './harness.mjs'

// --help / -h：只打印用法，不起浏览器、不读构建目录
const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(USAGE)
  process.exit(0)
}

const here = dirname(fileURLToPath(import.meta.url))
const site = join(here, '..')
const dist = join(site, 'dist')
const { segment, check, ...runner } = createRunner()
/** 页面的地址：empty / fixture / nodata 三个夹具根与 real（构建好的那一份真实导出）。开跑前才填上（见文件末尾）。 */
const url = {}
const consoleErrors = []
let roots = null
let noexportErrs = null

const LONE = 'doi:10.1234/fixture-lone'
const noticeText = async (p) => ((await p.locator('[data-export-notice]').count()) > 0 ? p.locator('[data-export-notice]').innerText() : '')
const fixA = () => `${url.fixture}/#/w/doi%3A10.1234%2Ffixture-a`
const emptyWork = () => `${url.empty}/#/w/doi%3A10.1000%2Fblind1`

/** 真实导出（本仓账本经 pnpm export 出来的那一份）里几段都要用的东西：只读文件，读一次。 */
let realCache = null
function realExport() {
  if (realCache) return realCache
  const real = join(dist, 'export', 'v1')
  const index = existsSync(join(real, 'suggestions.json')) ? JSON.parse(readFileSync(join(real, 'suggestions.json'), 'utf8')) : null
  const nIndex = existsSync(join(real, 'neighbors.json')) ? JSON.parse(readFileSync(join(real, 'neighbors.json'), 'utf8')) : null
  const rows = nIndex && nIndex.counts.with_core > 0 ? nIndex.shards.flatMap((sh) => readFileSync(join(real, sh.path), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))) : []
  // 打标签器建议的（账本里有）与只来自名片关键词的（账本里没有）都要有：两种按钮都测得到
  const ledgerKeysOf = (workId) => {
    const f = join(real, suggestionShard(workId))
    const sugRows = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
    return new Set((sugRows.find((r) => r.work_id === workId)?.models ?? []).flatMap((m) => m.tags.map((x) => x.tag_key)))
  }
  const withCore = rows.find((r) => {
    if (!(r.counts.core > 0 && r.neighbors.some((x) => x.r === 'core'))) return false
    const vals = Object.values(r.seed.slots).flat().filter((v) => v.source === 'model')
    const keys = ledgerKeysOf(r.work_id)
    return vals.some((v) => keys.has(v.key)) && vals.some((v) => !keys.has(v.key))
  })
  realCache = { real, index, nIndex, rows, ledgerKeysOf, withCore }
  return realCache
}

/** 真实导出里两份旁路索引（模型建议、同议题）都列着它那一片的一篇：它的作品页地址 */
function sideShardWorkUrl() {
  const { real } = realExport()
  const sIndex = JSON.parse(readFileSync(join(real, 'suggestions.json'), 'utf8'))
  const nIndex2 = JSON.parse(readFileSync(join(real, 'neighbors.json'), 'utf8'))
  const firstOf = (sh) => JSON.parse(readFileSync(join(real, sh.path), 'utf8').split('\n')[0])
  // 两份索引都列着它那一片的一篇
  const listedN = new Set(nIndex2.shards.map((s) => s.path.replace('neighbors/', '')))
  const both = sIndex.shards.find((s) => listedN.has(s.path.replace('suggestions/', '')))
  const W = firstOf(both)
  return `${url.real}/#/w/${encodeURIComponent(W.work_id)}`
}

// 1 空导出（0 篇作品）
segment('empty export: home and about', async (s) => {
  const p = await s.page()
  let t
  await open(p, `${url.empty}/#/`)
  await p.waitForSelector('.shelf-card')
  t = await text(p)
  check('home renders', t.includes('打样书架') && t.includes('从本地 PDF 找 DOI'))
  check('home: empty export shelf', t.includes('导出里还没有作品'), t.match(/0 篇.*/)?.[0] ?? '')
  await s.shot(p, '01-home.png')
  await p.fill('input[data-focus="entry"]', '10.1000/xyz123')
  await p.click('button[data-focus="go"]')
  t = await text(p)
  check('home: DOI → ask OpenAlex button', await p.locator('button[data-focus="ask-openalex"]').isVisible() && t.includes('向 OpenAlex 查询') && t.includes('IP'))
  await s.shot(p, '02-home-doi.png')
  await p.fill('input[data-focus="entry"]', 'A randomised trial of something')
  await p.click('button[data-focus="go"]')
  check('home: title → search candidates button', await p.locator('button[data-focus="search"]').isVisible())
  // about
  await open(p, `${url.empty}/#/about`)
  t = await text(p)
  check('about renders policy', t.includes('裁决参数') && t.includes('threshold') && t.includes('min_disputers') && t.includes('单侧 90%'))
  await s.shot(p, '03-about.png')
})

// 作品页（无名片）：三问、数字卡、切语言不丢草稿（这几步必须在同一段里：草稿是一步步填出来的）
segment('work form: three questions, numbers card, locale switch', async (s) => {
  const p = await s.page()
  let t
  await open(p, `${url.empty}/#/w/doi%3A10.1000%2Fxyz123`)
  t = await text(p)
  check('work (no card) renders three questions', t.includes('它讲什么') && t.includes('它是什么研究') && t.includes('主结局偏向哪边') && t.includes('没有名片'))
  // @spec SMT-SITE-001
  check('work: design not preselected', (await p.locator('input[name="design"]:checked').count()) === 0)
  check('work: submit empty', t.includes('还没有可提交的内容'))
  await p.fill('input[data-focus="newtag"]', 'Insomnia CBT')
  t = await text(p)
  check('work: tag normalised live', t.includes('归一为「insomnia cbt」'))
  await p.keyboard.press('Enter')
  await p.check('input#design-rct')
  t = await text(p)
  // @spec SMT-SITE-001
  check('work: design needs locator issue', t.includes('选了研究设计就要写原文位置'))
  await p.fill(SEL.designLocator, 'Methods para 2')
  await p.fill('input[data-focus="outcome"]', 'ISI')
  await p.check('input#direction-favours')
  await p.fill(SEL.rowLocator, 'Table 3')
  t = await text(p)
  // @spec SMT-SITE-002
  check('work: preview says pending first', t.includes('你这条先是「待定」') && t.includes('现在能画的最好的图'))
  check('work: form has no issues', t.includes('没有问题'), t.match(/表单检查[\s\S]{0,200}/)?.[0]?.replace(/\n/g, ' | '))
  const payload = JSON.parse(await p.locator('textarea.json').inputValue())
  check('work: payload shape', payload.form === 'annotate/1' && payload.work_id === 'doi:10.1000/xyz123' && payload.items.length === 3 && payload.items.some((i) => i.kind === 'row' && i.payload.context.row_id === 'o1' && i.payload.direction === 'favours'), JSON.stringify(payload.items.map((i) => `${i.kind}/${i.op}/${i.subject}`)))
  // 数字卡
  await p.click('details.numbers summary')
  await p.selectOption('details.numbers select', 'smd')
  const nums = p.locator('details.numbers input[inputmode="decimal"]')
  await nums.nth(0).fill('-0.5'); await nums.nth(1).fill('-0.9'); await nums.nth(2).fill('-0.1'); await nums.nth(3).fill('120'); await nums.nth(4).fill('0.01')
  await p.check('input#hib-false')
  const ctxInputs = p.locator('details.numbers .grid3').nth(1).locator('input')
  await ctxInputs.nth(0).fill('placebo'); await ctxInputs.nth(2).fill('8 weeks')
  t = await text(p)
  const payload2 = JSON.parse(await p.locator('textarea.json').inputValue())
  const rowItem = payload2.items.find((i) => i.kind === 'row')
  check('work: numbers → effect in payload', rowItem?.payload.effect?.metric === 'smd' && rowItem.payload.effect.value === -0.5 && rowItem.payload.context.kind === 'continuous' && rowItem.payload.context.comparison === 'placebo')
  check('work: frame preview appears', t.includes('哪个 frame 变了') && !t.includes('没有数字行'), t.match(/哪个 frame 变了[\s\S]{0,300}/)?.[0]?.replace(/\n/g, ' | '))
  check('work: submit enabled', !(await p.locator('.submit button.primary').isDisabled()))
  await s.shot(p, '04-work-form.png')
  // 英文
  await setLocale(p, 'en')
  t = await text(p)
  // @spec SMT-SITE-003
  check('locale switch keeps draft', t.includes('Three questions') && t.includes('Insomnia CBT') && t.includes('Your submission starts as'))
  await s.shot(p, '05-work-en.png')
  // 切换语言后整份草稿都在，不只是标签：要提交的内容逐字相同，单选、数字、结局都还填着，提交按钮没有被禁用
  {
    const filled = async () => {
      const boxes = p.locator('details.numbers input[inputmode="decimal"]')
      const values = []
      for (let i = 0; i < 5; i++) values.push(await boxes.nth(i).inputValue())
      return {
        payload: await p.locator('textarea.json').inputValue(),
        numbers: values.join(','),
        outcome: await p.locator('input[data-focus="outcome"]').inputValue(),
        radios: [await p.isChecked('input#design-rct'), await p.isChecked('input#direction-favours'), await p.isChecked('input#hib-false')].join(','),
        blocked: await p.locator('.submit button.primary').isDisabled(),
      }
    }
    const expected = { payload: JSON.stringify(payload2, null, 2), numbers: '-0.5,-0.9,-0.1,120,0.01', outcome: 'ISI', radios: 'true,true,true', blocked: false }
    const english = await filled()
    // @spec SMT-SITE-003
    check('locale switch keeps the whole draft: payload identical, numbers, outcome and choices still filled, submit still enabled',
      JSON.stringify(english) === JSON.stringify(expected), `payloadSame=${english.payload === expected.payload} numbers=${english.numbers} outcome=${english.outcome} radios=${english.radios} blocked=${english.blocked}`)
    await setLocale(p, 'zh')
    await setLocale(p, 'en')
    const again = await filled()
    // @spec SMT-SITE-003
    check('locale switch back and forth leaves the draft unchanged', JSON.stringify(again) === JSON.stringify(expected), `payloadSame=${again.payload === expected.payload} numbers=${again.numbers}`)
  }
  await setLocale(p, 'zh')
})

// 2 夹具导出
segment('fixture export: shelf', async (s) => {
  const p = await s.page()
  let t
  await open(p, `${url.fixture}/#/`)
  t = await text(p)
  check('fixture: shelf lists works', t.includes('A fixture trial') && t.includes('ADHD'))
  check('fixture: a single-line shard is read as one work', t.includes('A lone fixture paper in its own shard'))
  await s.shot(p, '06-home-fixture.png')
})

segment('fixture work: card, status and model suggestions', async (s) => {
  const p = await s.page()
  let t
  await open(p, `${url.fixture}/#/w/doi%3A10.1234%2Ffixture-a`)
  t = await text(p)
  check('fixture work: card + status', t.includes('Journal of Fixtures') && t.includes('这篇现在被说成什么') && t.includes('ADHD') && t.includes('争议') && t.includes('待定') && t.includes('Table 2'))
  check('fixture work: model suggestions separate', t.includes('建议 · 模型') && t.includes('Attention Deficit Disorders'))
  // 账本里的模型建议：来自导出的旁路文件，标明不计票；不进「这篇现在被说成什么」，点一下只填输入框
  const ledger = p.locator('.ledger-suggestions')
  const ledgerText = await ledger.innerText()
  // @spec SMT-SITE-004
  check('fixture work: ledger model suggestions shown as not counted', t.includes('模型建议 · 不计票') && ledgerText.includes('fixture-tagger') && ledgerText.includes('r1-abc') && ledgerText.includes('不计票') && ledgerText.includes('Neurofeedback') && ledgerText.includes('90%') && ledgerText.includes('Twin study'), ledgerText.replace(/\n/g, ' | '))
  const saidBefore = await p.locator('ul.said').first().innerText()
  // @spec SMT-SITE-004
  check('fixture work: model suggestions are not statements', !saidBefore.includes('Neurofeedback') && !saidBefore.includes('Twin study') && (await p.locator('ul.newtags li').count()) === 0)
  await ledger.locator(SEL.fixtureModelChip).first().click()
  // @spec SMT-SITE-004
  check('fixture work: clicking a model suggestion only fills the box', (await p.locator('input[data-focus="newtag"]').inputValue()) === 'Neurofeedback' && (await p.locator('ul.newtags li').count()) === 0 && (await p.locator('ul.said').first().innerText()) === saidBefore)
  await p.fill('input[data-focus="newtag"]', '')
  await s.shot(p, '07a-work-model-suggestions.png')
})

// 盲复录
segment('fixture work: blind re-extraction and vote', async (s) => {
  const p = await s.page()
  let t
  await open(p, fixA())
  await p.click(SEL.reextractStart)
  t = await text(p)
  // @spec SMT-SITE-006
  check('re-extract: original hidden by default', t.includes('盲复录第 o1 行') && !t.includes('你看过原值'))
  const re = p.locator('.reextract')
  await re.locator('select').nth(0).selectOption('smd')
  const rin = re.locator('input[inputmode="decimal"]')
  await rin.nth(0).fill('-0.42'); await rin.nth(1).fill('-0.71'); await rin.nth(2).fill('-0.13'); await rin.nth(3).fill('212'); await rin.nth(4).fill('0.004')
  await re.locator('select').nth(1).selectOption('false')
  await re.locator('select').nth(2).selectOption('favours')
  await re.locator(SEL.compare).click()
  t = await text(p)
  check('re-extract: match → endorse', t.includes('一致：将作为「认可」提交'))
  let p3 = JSON.parse(await p.locator('textarea.json').inputValue())
  let rev = p3.items.find((i) => i.kind === 'review')
  // @spec SMT-SITE-006
  check('re-extract payload', rev?.op === 'endorse' && rev.payload.re_extraction?.effect?.value === -0.42 && rev.payload.peeked === false, JSON.stringify(rev))
  await rin.nth(0).fill('-0.5')
  await re.locator(SEL.peek).click()
  await re.locator(SEL.compare).click()
  t = await text(p)
  p3 = JSON.parse(await p.locator('textarea.json').inputValue())
  rev = p3.items.find((i) => i.kind === 'review')
  // @spec SMT-SITE-006
  check('re-extract: mismatch + peeked → dispute', t.includes('不一致') && t.includes('你看过原值') && rev?.op === 'dispute' && rev.payload.peeked === true && rev.payload.reason.includes('value'), rev?.payload.reason)
  // 投票
  await p.locator('ul.said li').first().locator(SEL.dispute).click()
  t = await text(p)
  check('vote dispute needs reason', t.includes('不认可的理由'))
  await s.shot(p, '07-work-fixture.png')
})

// 标签页
segment('tag page', async (s) => {
  const p = await s.page()
  let t
  await open(p, `${url.fixture}/#/t/adhd`)
  t = await text(p)
  check('tag page', t.includes('标签「ADHD」') && t.includes('3 篇作品') && t.includes('现在能画的最好的图') && t.includes('frame'), t.match(/这批作品能画到哪一级[\s\S]{0,300}/)?.[0]?.replace(/\n/g, ' | '))
  await s.shot(p, '08-tag.png')
  // 地址里的标签写成大写、夹着多余空格：打开的是同一个标签的页面
  await open(p, `${url.fixture}/#/t/${encodeURIComponent('  ADHD ')}`)
  t = await text(p)
  // @spec SMT-SITE-029
  check('tag page: key in the address is case-insensitive', t.includes('标签「ADHD」') && t.includes('3 篇作品'), t.slice(0, 200))
  // @spec SMT-SITE-029
  check('tag page: says what it counts', t.includes('这里只算有人提出过的标签') && t.includes('模型的建议不计票'), t.slice(0, 300))
  // 没有人提出过的标签（哪怕模型建议过）：说没有，并写明模型建议不算在内
  await open(p, `${url.fixture}/#/t/Nobody-Proposed-This`)
  t = await text(p)
  // @spec SMT-SITE-029
  check('tag page: tag nobody proposed → none, with the scope note', t.includes('导出里还没有带这个标签的作品') && t.includes('模型的建议不计票，不算在内'), t.slice(0, 300))
})

// 真实导出（本仓账本经 pnpm export 出来的那一份）：旁路文件里的第一篇，作品页上要看得到它的模型建议
segment('real export: model suggestions and cards', async (s) => {
  const p = await s.page()
  const { real, index } = realExport()
  check('real export: suggestions.json present', index !== null && Array.isArray(index.shards))
  // 本仓的账本里一直有模型建议（样本脚本与贡献包）：这里为空就是导出坏了，不许悄悄跳过
  check('real export: has model suggestions', !!index && index.shards.length > 0 && index.counts.suggestions > 0)
  if (index && index.shards.length > 0) {
    const first = JSON.parse(readFileSync(join(real, index.shards[0].path), 'utf8').split('\n')[0])
    await open(p, `${url.real}/#/w/${encodeURIComponent(first.work_id)}`)
    await p.waitForSelector('.ledger-suggestions button.chip.model')
    const lt = await p.locator('.ledger-suggestions').innerText()
    // 这一篇的名片也要读得到：线上多数分片只有一行，整片恰好是一个合法的 JSON 对象，不能被当成「不是数组」丢掉
    const manifest = JSON.parse(readFileSync(join(real, 'manifest.json'), 'utf8'))
    const single = manifest.shards.find((sh) => sh.works === 1)
    const exported = manifest.shards.flatMap((sh) => readFileSync(join(real, sh.path), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    const mine = exported.find((w) => w.work_id === first.work_id)
    if (mine?.card?.title) {
      // 名片在另一个分片里，与模型建议各取各的：等到标题出现为止，不靠固定的等待时间（机器忙的时候 400 毫秒不够，这条会偶发失败）
      await p.waitForFunction((title) => document.body.innerText.includes(title), mine.card.title.slice(0, 40), { timeout: 15000 }).catch(() => {})
      check('real export: card of that work is loaded', (await text(p)).includes(mine.card.title.slice(0, 40)), mine.card.title.slice(0, 60))
    }
    if (single) {
      const lone = JSON.parse(readFileSync(join(real, single.path), 'utf8').split('\n')[0])
      await open(p, `${url.real}/#/w/${encodeURIComponent(lone.work_id)}`)
      check('real export: a single-line shard is read as one work', !!lone.card?.title && (await text(p)).includes(lone.card.title.slice(0, 40)) && !(await text(p)).includes('没有名片'), single.path)
    }
    check('real export: work page shows ledger model suggestions', first.models.every((mo) => lt.includes(mo.id)) && lt.includes(first.models[0].tags[0].label) && lt.includes('不计票'), `${first.work_id} · ${first.models.map((mo) => mo.id).join(', ')}`)
  }
})

// 研究框架与同议题（neighbors 旁路文件）：挑一篇有核心邻居的
segment('frames: groups, neighbours and votes', async (s) => {
  const p = await s.page()
  const { nIndex, ledgerKeysOf, withCore } = realExport()
  check('real export: neighbors.json present', !!nIndex && Array.isArray(nIndex.shards) && nIndex.counts.works > 0)
  check('real export: the export has works with core neighbours (otherwise the checks below would be skipped)', !!nIndex && nIndex.counts.with_core > 0)
  if (nIndex && nIndex.counts.with_core > 0) {
    check('real export: some work has core neighbours and model-suggested groups', !!withCore)
    if (withCore) {
      await open(p, `${url.real}/#/w/${encodeURIComponent(withCore.work_id)}`)
      await p.waitForSelector('.frames .frame-group')
      const ft = await p.locator('.frames').innerText()
      // @spec SMT-SITE-010
      check('frames: four groups are shown', (await p.locator('.frames .frame-group').count()) === 4 && ['研究对象', '干预 / 暴露', '对照', '结局'].every((g) => ft.includes(g)), ft.slice(0, 120))
      check('frames: model suggestions are dashed and marked as not votes', (await p.locator('.frames .chip.frame-model').count()) > 0 && (await p.locator('.frames .chip.frame-model').first().getAttribute('title')).includes('不计票'))
      const core = withCore.neighbors.find((x) => x.r === 'core')
      // @spec SMT-SITE-010
      check('frames: core neighbours are listed with per-group explanation and link to their pages', ft.includes('核心') && (!core.t || ft.includes(core.t.slice(0, 30))) && (await p.locator(`.frames a[href="#/w/${encodeURIComponent(core.w)}"]`).count()) > 0, core.w)
      // @spec SMT-SITE-010
      check('frames: page says grouping never pools numbers', ft.includes('不把数字合起来'))
      // 按组投票：按导出里已知的标签挑芯片——打标签器建议的（账本里有）给认可 / 不认可 / 不确定；只来自名片关键词的给「认可并提出」
      const countOf = async () => Number(((await p.locator('h3 small').allInnerTexts()).join(' ').match(/(\d+)\s*(条断言|assertions)/) ?? [])[1] ?? 0)
      const ledgerKeys = ledgerKeysOf(withCore.work_id)
      const modelVals = Object.values(withCore.seed.slots).flat().filter((v) => v.source === 'model')
      const taggerKey = modelVals.find((v) => ledgerKeys.has(v.key))?.key
      const keywordKey = modelVals.find((v) => !ledgerKeys.has(v.key))?.key
      check('frames: the chosen work has both a tagger suggestion and a keyword-only suggestion', !!taggerKey && !!keywordKey, `${taggerKey} / ${keywordKey}`)
      const tChip = p.locator(`.frames .frame-chip[data-key="${taggerKey}"]`)
      const kChip = p.locator(`.frames .frame-chip[data-key="${keywordKey}"]`)
      check('frames: a tagger suggestion gets agree / disagree / unsure; a keyword-only one gets only "agree and propose"',
        (await tChip.getAttribute('data-action')) === 'vote' && (await tChip.locator('button.vote').count()) === 3 && (await kChip.getAttribute('data-action')) === 'propose' && (await kChip.locator('button.vote').count()) === 1)
      const before0 = await countOf()
      await tChip.locator('button[data-op="endorse"]').click()
      check('frames: ✓ on a tagger suggestion adds exactly one endorsement to the draft', (await tChip.locator('button[data-op="endorse"]').getAttribute('aria-pressed')) === 'true' && (await countOf()) === before0 + 1, `${before0} → ${await countOf()}`)
      await tChip.locator('button[data-op="dispute"]').click()
      // @spec SMT-SITE-005
      check('frames: ✗ replaces the endorsement (still one vote) and asks for a reason that blocks submit until written',
        (await countOf()) === before0 + 1 && (await tChip.locator('input.reason').count()) === 1 && (await text(p)).includes('不认可的理由'))
      // 提示之外，提交按钮真的被禁用：没写理由禁用、九个字仍禁用、十个字放行、清空后又禁用
      {
        const submit = p.locator('.submit button.primary')
        const reasonBox = tChip.locator('input.reason')
        const empty = await submit.isDisabled()
        await reasonBox.fill('123456789')
        const nine = await submit.isDisabled()
        await reasonBox.fill('1234567890')
        const ten = await submit.isDisabled()
        const sent = JSON.parse(await p.locator('textarea.json').inputValue()).items.find((i) => i.op === 'dispute')?.payload?.reason
        await reasonBox.fill('')
        const cleared = await submit.isDisabled()
        // @spec SMT-SITE-005
        check('frames: a dispute keeps the submit button disabled until the reason has ten characters',
          empty === true && nine === true && ten === false && cleared === true && sent === '1234567890', `empty=${empty} nine=${nine} ten=${ten} cleared=${cleared} reason=${sent}`)
      }
      await tChip.locator('button[data-op="dispute"]').click()
      // @spec SMT-SITE-005
      check('frames: pressing the same button again withdraws the vote', (await countOf()) === before0)
      await kChip.locator('button.vote').click()
      const newTags1 = await p.locator('ul.newtags').innerText()
      check('frames: "agree and propose" puts the keyword-only suggestion into the new tags', (await kChip.locator('button.vote').getAttribute('aria-pressed')) === 'true' && newTags1.length > 0)
      await kChip.locator('button.vote').click()
      check('frames: pressing "agree and propose" again takes it back out', (await kChip.locator('button.vote').getAttribute('aria-pressed')) === 'false' && !(await p.locator('ul.newtags').innerText()).includes(newTags1.split('·')[0].trim()))
    }
  }
})

// 社区已确认的标签在分组区与右侧各有一组按钮：点一处，两处一起变；理由同步；只算一票
segment('frames: one tag in two places, failed shard', async (s) => {
  const p = await s.page()
  const { real, index, nIndex, rows, withCore } = realExport()
  if (nIndex && nIndex.counts.with_core > 0) {
    const communityRow = rows.find((r) => Object.values(r.seed.slots).flat().some((v) => v.source === 'community'))
    check('real export: some work has a community-confirmed tag in its groups', !!communityRow)
    if (communityRow) {
      const key = Object.values(communityRow.seed.slots).flat().find((v) => v.source === 'community').key
      await open(p, `${url.real}/#/w/${encodeURIComponent(communityRow.work_id)}`)
      await p.waitForSelector(`.frames .frame-chip[data-key="${key}"] .votes`)
      const left = p.locator(`.frames .frame-chip[data-key="${key}"]`)
      const right = p.locator(`.status-card [role="group"][aria-label="tag:${key}"]`)
      const countOf = async () => Number(((await p.locator('h3 small').allInnerTexts()).join(' ').match(/(\d+)\s*(条断言|assertions)/) ?? [])[1] ?? 0)
      const beforeVotes = await countOf()
      await left.locator('button[data-op="dispute"]').click()
      await left.locator('input.reason').fill('the paper studies adults only')
      check('frames: the same tag\'s buttons on the right redraw together, the reason is mirrored, and it is one vote',
        (await right.locator('button[data-op="dispute"]').getAttribute('aria-pressed')) === 'true' && (await right.locator('input.reason').inputValue()) === 'the paper studies adults only' && (await countOf()) === beforeVotes + 1)
      // 旁路文件这次没取成：如实说没取到，不说成「没有」
      const before = consoleErrors.length
      await p.route('**/neighbors/*.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
      // 挑一篇前面没打开过的（打开过的那片已经缓存，注入的 500 碰不到）
      const firstSuggested = index && index.shards.length > 0 ? JSON.parse(readFileSync(join(real, index.shards[0].path), 'utf8').split('\n')[0]).work_id : null
      const other = [...rows].reverse().find((r) => r.work_id !== withCore.work_id && r.work_id !== firstSuggested)
      await open(p, `${url.real}/#/w/${encodeURIComponent(other.work_id)}`)
      const ftx = await p.locator('.frames').innerText()
      // @spec SMT-SITE-009
      check('frames: a failed shard fetch is not shown as none', ftx.includes('没取到') && !ftx.includes('还没有这一篇'), ftx.slice(0, 120))
      await p.unroute('**/neighbors/*.jsonl')
      const injected = consoleErrors.splice(before)
      consoleErrors.push(...injected.filter((e) => !injected500(e)))
    }
  }
})

// 候选数字（模型从摘要读出、未经核对）与候选森林图：挑一篇核心组里有 ≥ 2 项研究、同结局同度量的
segment('candidates: blind copy and forest plot', async (s) => {
  const p = await s.page()
  const { real, nIndex, rows } = realExport()
  if (nIndex && nIndex.counts.with_core > 0) {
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
      await open(p, `${url.real}/#/w/${encodeURIComponent(forestSeed.work_id)}`)
      await p.waitForSelector('.candidates li.cand')
      const ct = await p.locator('.candidates').innerText()
      // @spec SMT-SITE-007
      check('candidates: marked as read by a model from the abstract and not checked; numbers hidden by default',
        ct.includes('模型从摘要读出、未经核对') && (await p.locator('.candidates .cand-nums').allInnerTexts()).every((x) => x === '数字已藏起'), ct.slice(0, 160))
      check('candidates: forest plot is collapsed until opened', (await p.locator('.cand-forests').getAttribute('open')) === null)
      // 盲复录：照候选抄一遍 → 一致；把我抄的填进表单
      const li = p.locator('.candidates li.cand').first()
      await li.locator('button[data-action="reextract"]').click()
      await li.locator('select').first().selectOption(c0.metric)
      for (const k of ['value', 'ci_low', 'ci_high', 'n', 'p_value']) if (c0[k] !== null) await li.locator(`input[data-field="${k}"]`).fill(String(c0[k]))
      const sels = li.locator('select')
      if (c0.higher_is_better !== null) await sels.nth(1).selectOption(String(c0.higher_is_better))
      if (c0.direction) await sels.nth(2).selectOption(c0.direction)
      await li.locator('button[data-action="compare"]').click()
      // @spec SMT-SITE-007
      check('candidates: a blind copy that agrees is reported as matching, without showing the model\'s numbers', (await li.locator('[data-result]').getAttribute('data-result')) === 'match' && (await li.locator('.cand-nums').innerText()) === '数字已藏起')
      await li.locator('button[data-action="fill"]').click()
      check('candidates: "put my numbers into the form" fills the outcome and the numbers card', (await p.locator('input[data-focus="outcome"]').inputValue()) === (c0.outcome ?? '') && (await p.locator('details.numbers').getAttribute('open')) !== null)
      // 抄得不一样：只说哪些字段不同
      const li2 = p.locator('.candidates li.cand').first()
      await li2.locator('input[data-field="value"]').fill(String(c0.value + 1))
      check('candidates: editing a field withdraws the earlier comparison and "fill"', (await li2.locator('[data-result]').count()) === 0 && (await li2.locator('button[data-action="fill"]').count()) === 0)
      await li2.locator('button[data-action="compare"]').click()
      // @spec SMT-SITE-007
      check('candidates: a differing copy names the differing fields only', (await li2.locator('[data-result]').getAttribute('data-result')) === 'diff' && (await li2.locator('[data-result]').innerText()).includes('点估计') && !/\bvalue\b/.test(await li2.locator('[data-result]').innerText()), await li2.locator('[data-result]').innerText())
      await p.locator('.cand-forests summary').click()
      // 展开是异步的（toggle 事件）：等到候选上出现「看过」的那一行
      await p.waitForSelector('.candidates li.cand small.warn.block', { timeout: 5000 }).catch(() => {})
      const blocks = p.locator('.cand-forest-block')
      await p.locator('.candidates').screenshot({ path: s.shots ? join(s.shots, '10-candidates.png') : join(roots.tmp, 'x.png') }).catch(() => {})
      const studies = Number(await blocks.first().getAttribute('data-studies'))
      // @spec SMT-SITE-008
      check('candidates: the forest plot has one row per study (≥ 2) and no pooled diamond', (await blocks.count()) > 0 && studies >= 2 && (await p.locator('.cand-forest polygon').count()) === 0 && (await blocks.first().locator('rect').count()) === studies, String(studies))
      // @spec SMT-SITE-008
      check('candidates: opening the forest plot marks the candidates as seen and withdraws "fill"', (await p.locator('.candidates').innerText()).includes('不再是盲的') && (await p.locator('.candidates button[data-action="fill"]').count()) === 0)
    }
  }
})

// 没有候选文件的根：如实说没有
segment('candidates: none', async (s) => {
  const p = await s.page()
  await open(p, `${url.fixture}/#/w/doi%3A10.1234%2Ffixture-a`)
  await p.waitForSelector('.candidates')
  check('candidates: a root without candidates.json says there are none', (await p.locator('.candidates').innerText()).includes('这一篇没有候选数字'))
})

// 旁路文件这次没取成（服务器错误）：如实说没取到，不说成「没有」
segment('suggestions: fetch failure', async (s) => {
  const p = await s.page()
  const beforeInjected = consoleErrors.length
  await p.route('**/suggestions/*.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await open(p, `${url.fixture}/#/w/doi%3A10.1234%2Ffixture-b`)
  const failedText = await p.locator('.ledger-suggestions').innerText()
  // @spec SMT-SITE-009
  check('suggestions fetch failure is not shown as none', failedText.includes('没取到') && !failedText.includes('没有给这篇'), failedText)
  await p.unroute('**/suggestions/*.jsonl')
  // 这一步的 500 是故意注入的：只把它造成的「资源加载失败」从控制台记录里拿掉，别的错误照样算
  {
    const injected = consoleErrors.splice(beforeInjected)
    consoleErrors.push(...injected.filter((e) => !injected500(e)))
  }
})

// 没有旁路文件的根：如实说没有，不报错
segment('suggestions: none', async (s) => {
  const p = await s.page()
  await open(p, `${url.empty}/#/w/doi%3A10.1000%2Fxyz123`)
  check('work without suggestions says none', (await p.locator('.ledger-suggestions').innerText()).includes('账本里没有给这篇的模型建议'))
})

// 本地 PDF：真的让 pdfjs 读一份最小的 PDF（第一页写着 DOI），找到后填进输入框；文件不上传
segment('local pdf', async (s) => {
  const p = await s.page()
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
  await open(p, `${url.fixture}/#/`)
  await p.waitForSelector('#pdf-file', { state: 'attached' })
  await p.setInputFiles('#pdf-file', { name: 'fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'latin1') })
  await p.waitForFunction(() => document.querySelector('input[data-focus="entry"]')?.value?.includes('10.1234'), null, { timeout: 15000 }).catch(() => {})
  check('pdf: the DOI on page one of a local PDF is found by pdfjs and put into the box', (await p.locator('input[data-focus="entry"]').inputValue()) === '10.1234/fixture-a', await p.locator('input[data-focus="entry"]').inputValue())
})

// 没取到 ≠ 没有：作品分片失败、加载中查找、请求挂住。每段用自己的页面（各自的拦截与假时钟互不影响）；
// 故意注入的失败会让浏览器报「资源加载失败 / 请求中止」，这些不算脚本错误，只收真正的脚本异常。
segment('partial export', async (s) => {
  // ① 一个作品分片回 500
  const p = await s.faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await open(p, `${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  let notice = await noticeText(p)
  let body = await p.locator('body').innerText()
  // @spec SMT-SITE-012
  check('partial export: home says the data is incomplete and names the part that failed; fetched works still show',
    notice.includes('数据不全') && notice.includes('works/cd.jsonl') && !notice.includes('works/ab.jsonl') && body.includes('A fixture trial') && !body.includes('A lone fixture paper'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.fill('input[data-focus="entry"]', LONE.slice(4))
  await p.click('button[data-focus="go"]')
  let result = await p.locator('.result').innerText()
  // @spec SMT-SITE-012
  check('partial export: looking up a work from the failed part is not answered with "not here yet"', !result.includes('本站导出里还没有这篇的名片') && result.includes('数据不全'), result.replace(/\n/g, ' | '))
  await open(p, `${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  notice = await noticeText(p)
  const status = await p.locator('.status-card').innerText()
  const bib = await p.locator('.card.bib').innerText()
  // @spec SMT-SITE-012
  check('partial export: the page of a work from the failed part says it may be in the part that was not fetched, not "nobody has said anything"',
    notice.includes('works/cd.jsonl') && !status.includes('还没有人说过什么') && status.includes('没取到') && bib.includes('没取到'), `${status.replace(/\n/g, ' | ')} ‖ ${bib.replace(/\n/g, ' | ').slice(0, 160)}`)
  await open(p, `${url.fixture}/#/t/solo`)
  await p.waitForSelector('.page.tag')
  const tagText = await p.locator('.page.tag').innerText()
  // @spec SMT-SITE-012
  check('partial export: the page of a tag carried only by works in the failed part does not say "no work carries this tag"',
    !tagText.includes('导出里还没有带这个标签的作品') && tagText.includes('数据不全'), tagText.replace(/\n/g, ' | '))
  await setLocale(p, 'en')
  const noticeEn = await noticeText(p)
  await setLocale(p, 'zh')
  // @spec SMT-SITE-012
  check('partial export: the English notice names the part and the reason without full-width brackets',
    noticeEn.includes('works/cd.jsonl (request failed)') && !/[（）]/.test(noticeEn), noticeEn.replace(/\n/g, ' | '))
  await open(p, `${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  await p.unroute('**/export/v1/works/cd.jsonl')
  if ((await p.locator('[data-action="retry-export"]').count()) > 0) await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.body.innerText.includes('A lone fixture paper'), null, { timeout: 5000 }).catch(() => {})
  await settled(p)
  // @spec SMT-SITE-012
  check('partial export: retry fetches the missing part; the notice goes away and the work shows', (await noticeText(p)) === '' && (await p.locator('.card.bib').innerText()).includes('A lone fixture paper'), await noticeText(p))
})

segment('partial export: shard answered with 404', async (s) => {
  // ①b 清单里列着的分片，服务器回 404：同样是没取到，不是空片
  const p = await s.faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await open(p, `${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  const notice = await noticeText(p)
  // @spec SMT-SITE-012
  check('partial export: a shard listed in the manifest but answered with 404 counts as not fetched, and the notice says so',
    notice.includes('数据不全') && notice.includes('works/cd.jsonl') && notice.includes('清单里有、服务器上没有') && (await p.locator('.shelf-card').innerText()).includes('A fixture trial'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
})

segment('garbled or truncated shard', async (s) => {
  // ①c 分片回 200，但内容不是数据（比如认证门户的网页），或正文被截断
  const p = await s.faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html>captive portal</html>' }))
  await open(p, `${url.fixture}/#/`)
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
  await settled(p)
  notice = await noticeText(p)
  let shelfText = await p.locator('.shelf-card').innerText()
  // @spec SMT-SITE-015
  check('truncated shard: fewer works than the manifest says is reported; the works that could be read still show',
    notice.includes('works/ab.jsonl') && notice.includes('内容不对') && !notice.includes('works/cd.jsonl') && shelfText.includes('A fixture trial') && shelfText.includes('A lone fixture paper') && !shelfText.includes('Second fixture trial'), notice.replace(/\n/g, ' | ') || '(页面上没有任何提示)')
  await p.unroute('**/export/v1/works/ab.jsonl')
  if ((await p.locator('[data-action="retry-export"]').count()) > 0) await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.body.innerText.includes('Second fixture trial'), null, { timeout: 5000 }).catch(() => {})
  await settled(p)
  // @spec SMT-SITE-015
  check('garbled shard: after a retry that gets the right content the notice goes away', (await noticeText(p)) === '' && (await p.locator('.shelf-card').innerText()).includes('Second fixture trial'), await noticeText(p))
})

segment('row gate', async (s) => {
  // ①d 不知道这篇已有哪些结果行（它在没取到的那一片里）：不让提交新抄的结果行
  const p = await s.faultPage()
  await p.route('**/export/v1/works/cd.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await open(p, `${url.fixture}/#/w/${encodeURIComponent(LONE)}`)
  await p.waitForSelector('.status-card')
  await p.fill('input[data-focus="newtag"]', 'Row gate tag')
  await p.keyboard.press('Enter')
  const tagOnly = (await p.locator('.submit button.primary').count()) === 1 && !(await p.locator('.submit button.primary').isDisabled())
  await p.fill('input[data-focus="outcome"]', 'ISI')
  await p.check('input#direction-favours')
  await p.fill(SEL.rowLocator, 'Table 3')
  const issuesText = await p.locator('.card.issues').innerText()
  // @spec SMT-SITE-017
  check('row gate: with the work in a part that was not fetched, a new result row is blocked (possible row-number clash) while a tag alone can be submitted',
    tagOnly && issuesText.includes('撞号') && issuesText.includes('再取一次') && (await p.locator('.submit button.primary').isDisabled()), `tagOnly=${tagOnly} ‖ ${issuesText.replace(/\n/g, ' | ')}`)
  await p.unroute('**/export/v1/works/cd.jsonl')
  await p.click('[data-action="retry-export"]')
  await p.waitForFunction(() => document.querySelector('.card.bib')?.textContent?.includes('A lone fixture paper'), null, { timeout: 5000 }).catch(() => {})
  await settled(p)
  // @spec SMT-SITE-017
  check('row gate: once the export is complete the row can be submitted', !(await p.locator('.card.issues').innerText()).includes('撞号') && !(await p.locator('.submit button.primary').isDisabled()), (await p.locator('.card.issues').innerText()).replace(/\n/g, ' | '))
  // 整份导出没取到：提示不说「标注照常可用」
  await p.route('**/export/v1/manifest.json', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await open(p, `${url.fixture}/#/`)
  await p.reload()
  await p.waitForSelector('[data-export-notice]', { timeout: 5000 }).catch(() => {})
  const failedNotice = await noticeText(p)
  // @spec SMT-SITE-017
  check('row gate: the "export not fetched" notice does not claim annotating works as usual; it limits the claim to tags and study design',
    failedNotice.includes('没取到') && !failedNotice.includes('标注照常可用') && failedNotice.includes('加标签'), failedNotice.replace(/\n/g, ' | ') || '(没有提示)')
})

segment('lookup while loading', async (s) => {
  // ② 导出还没到就查一篇导出里有的作品
  const p = await s.faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await go(p, `${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.1234/fixture-a')
  await p.click('button[data-focus="go"]')
  const early = await p.locator('.result').innerText()
  // @spec SMT-SITE-013
  check('lookup while the export is loading says "loading", not "not here yet", and does not offer the external index',
    early.includes('加载') && !early.includes('本站导出里还没有这篇的名片') && (await p.locator('button[data-focus="ask-openalex"]').count()) === 0, early.replace(/\n/g, ' | '))
  release()
  await p.waitForSelector('ul.shelf li')
  await settled(p)
  const late = await p.locator('.result').innerText()
  // @spec SMT-SITE-013
  check('lookup while loading: once the export arrives the answer appears without asking again, and the box keeps the query',
    late.includes('导出里已有这篇的名片') && (await p.locator('input[data-focus="entry"]').inputValue()) === '10.1234/fixture-a', late.replace(/\n/g, ' | ') || '(结果区是空的)')
})

segment('lookup while loading, then edited', async (s) => {
  // ②b 加载中查过之后改了输入框：加载完不把输入框改回去，也不替他接着查
  const p = await s.faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await go(p, `${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.1234/fixture-a')
  await p.click('button[data-focus="go"]')
  await p.fill('input[data-focus="entry"]', 'something else entirely')
  release()
  await p.waitForSelector('ul.shelf li')
  await settled(p)
  const boxAfter = await p.locator('input[data-focus="entry"]').inputValue()
  const resultAfter = await p.locator('.result').innerText()
  // @spec SMT-SITE-016
  check('lookup while loading, then the box is edited: the edit is kept and the earlier query is not answered',
    boxAfter === 'something else entirely' && !resultAfter.includes('导出里已有这篇的名片'), `box=${boxAfter} ‖ ${resultAfter.replace(/\n/g, ' | ')}`)
})

segment('lookup while loading, then left home', async (s) => {
  // ②c 加载中查过之后去了别的页面：加载完再回首页，输入框是空的，页面不自己查
  const p = await s.faultPage()
  let release
  const gate = new Promise((ok) => { release = ok })
  await p.route('**/export/v1/manifest.json', async (route) => { await gate; await route.continue() })
  await go(p, `${url.fixture}/#/`)
  await p.waitForSelector('input[data-focus="entry"]')
  await p.fill('input[data-focus="entry"]', '10.9999/not-here')
  await p.click('button[data-focus="go"]')
  await p.click('nav a[href="#/about"]')
  await p.waitForSelector('nav a[href="#/about"][aria-current="page"]')
  release()
  // 人在别的页面上，导出在这时取完
  await settled(p)
  await p.click('nav a[href="#/"]')
  await p.waitForSelector('ul.shelf li')
  const boxBack = await p.locator('input[data-focus="entry"]').inputValue()
  const resultBack = await p.locator('.result').innerText()
  // @spec SMT-SITE-016
  check('lookup while loading, then leaving home: coming back shows an empty box and no automatic answer',
    boxBack === '' && resultBack.trim() === '' && (await p.locator('button[data-focus="ask-openalex"]').count()) === 0, `box=${boxBack} ‖ ${resultBack.replace(/\n/g, ' | ')}`)
})

segment('export age', async (s) => {
  const p = await s.faultPage()
  const noteAt = async (hoursAgo) => {
    await p.route('**/export/v1/manifest.json', async (route) => {
      const res = await route.fetch()
      const generated_at = new Date(Date.now() - hoursAgo * 3_600_000 - 60_000).toISOString()
      await route.fulfill({ response: res, json: { ...(await res.json()), generated_at } })
    })
    await go(p, `${url.fixture}/#/`)
    await p.reload()
    await p.waitForSelector('[data-export-age]')
    const note = p.locator('[data-export-age]')
    const seen = `${await note.getAttribute('data-export-age')} ${await note.innerText()}`
    await p.unroute('**/export/v1/manifest.json')
    return seen
  }
  const [fresh, stale] = [await noteAt(5), await noteAt(72)]
  // @spec SMT-SITE-034
  check('shelf: says how old the export is; three days without an update is flagged',
    /^fresh .*\b5\b/.test(fresh) && /^stale .*\b3\b.*\b48\b/.test(stale), `${fresh} ‖ ${stale}`)
})

segment('hung requests', async (s) => {
  // ③ 请求挂住：假时钟拨过时限（真等太慢）。拦截里不回应＝一直挂着。
  const p = await s.faultPage()
  await p.clock.install()
  await p.route('**/export/v1/works/cd.jsonl', () => { /* 不回应 */ })
  await go(p, `${url.fixture}/#/`)
  await p.waitForSelector('.shelf-card')
  // 拨钟之前，别的部分都要已经取完：只剩被挂住的那一片在途（否则它们也会被算成超时）
  await onlyInFlight(p, (u) => u.endsWith('/export/v1/works/cd.jsonl'))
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
})

// ── 盲测找出来的问题 ──
// 结果行的原值缺省不露；在哪里看过都记「看过」
segment('blind row', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, fixA())
  await p.waitForSelector('.status-card ul.said')
  const status = await p.locator('.status-card').innerText()
  // @spec SMT-SITE-018
  check('blind row: the status card names the row (outcome, comparison, timepoint, location) without its numbers or direction',
    status.includes('ADHD-RS total score') && status.includes('placebo') && status.includes('8 weeks') && status.includes('Table 2') && !/0[.,]42|0[.,]71|0[.,]13|212|偏向干预/.test(status), status.replace(/\n/g, ' | ').slice(0, 400))
  const fillRight = async () => {
    const re = p.locator('.reextract')
    await re.locator('select').nth(0).selectOption('smd')
    const rin = re.locator('input[inputmode="decimal"]')
    await rin.nth(0).fill('-0.42'); await rin.nth(1).fill('-0.71'); await rin.nth(2).fill('-0.13'); await rin.nth(3).fill('212'); await rin.nth(4).fill('0.004')
    await re.locator('select').nth(1).selectOption('false')
    await re.locator('select').nth(2).selectOption('favours')
    await re.locator(SEL.compare).click()
    return (await payloadOf(p)).items.find((i) => i.kind === 'review' && i.subject === 'row:o1')
  }
  // 没看过：照抄一致 ⇒ peeked:false（原来的行为不变）
  await p.click(SEL.reextractStart)
  const blind = await fillRight()
  check('blind row: an unseen row copied correctly is recorded as not peeked', blind?.op === 'endorse' && blind.payload.peeked === false, JSON.stringify(blind?.payload))
  await p.locator(`.reextract ${SEL.cancel}`).click()
  // 在这一行上点「显示原值」（不在复录面板里）
  await p.click('.status-card [data-action="show-row"]')
  const shown = await p.locator('.status-card').innerText()
  check('blind row: "show original" on the row reveals the numbers', /0[.,]42/.test(shown) && shown.includes('212'), shown.replace(/\n/g, ' | ').slice(0, 300))
  await p.click(SEL.reextractStart)
  const seen = await fillRight()
  // @spec SMT-SITE-018
  check('blind row: after the row\'s numbers were shown, a re-extraction is recorded as peeked', seen?.payload.peeked === true && (await p.locator('.reextract').innerText()).includes('你看过原值'), JSON.stringify(seen?.payload))
  await p.locator(`.reextract ${SEL.cancel}`).click()
  await p.click('.status-card [data-action="show-row"]') // 再藏起来
  await p.click(SEL.reextractStart)
  const again = await fillRight()
  // @spec SMT-SITE-018
  check('blind row: cancelling and reopening the re-extraction does not forget that the numbers were seen', again?.payload.peeked === true, JSON.stringify(again?.payload))
  // 原值已经藏回去了；刷新页面，取消存下来的那次复录，重新复录：仍然是看过
  await p.locator(`.reextract ${SEL.cancel}`).click()
  await p.reload()
  await p.waitForSelector('.status-card ul.said')
  await settled(p)
  const afterReload = await p.locator('.status-card').innerText()
  await p.click(SEL.reextractStart)
  const reloaded = await fillRight()
  // @spec SMT-SITE-018
  check('blind row: reloading the page after hiding the numbers again does not turn "seen" back into "not seen"',
    !/0[.,]42|212/.test(afterReload) && reloaded?.op === 'endorse' && reloaded.payload.peeked === true && (await p.locator('.reextract').innerText()).includes('你看过原值'), JSON.stringify(reloaded?.payload))
})

// 只用键盘：逐字输入不丢焦点；按过的按钮焦点还在
segment('keyboard', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, fixA())
  await p.waitForSelector('.status-card ul.said')
  await p.click(SEL.reextractStart)
  const active = () => p.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}:${a.getAttribute('data-action') ?? a.getAttribute('data-field') ?? ''}:${a.closest('.reextract') ? 'panel' : a.closest('.row-face') ? 'row' : ''}` : 'none' })
  const box = p.locator('.reextract input[inputmode="decimal"]').nth(0)
  await box.click()
  await p.keyboard.type('-1.4')
  const typed = await p.locator('.reextract input[inputmode="decimal"]').nth(0).inputValue()
  const afterType = await active()
  await p.keyboard.press('Tab')
  await p.keyboard.type('-2.8')
  const second = await p.locator('.reextract input[inputmode="decimal"]').nth(1).inputValue()
  await p.locator('.reextract select').nth(0).focus()
  await p.keyboard.press('ArrowDown')
  const afterArrow = await active()
  const metric = await p.locator('.reextract select').nth(0).inputValue()
  // @spec SMT-SITE-030
  check('keyboard: typing into the re-extraction panel character by character keeps every character and the focus; arrow keys on a dropdown keep the focus',
    typed === '-1.4' && afterType === 'INPUT:value:panel' && second === '-2.8' && afterArrow.startsWith('SELECT:') && metric !== '', `typed="${typed}" focus=${afterType} second="${second}" select=${afterArrow} metric=${metric}`)
  // 比对之后再敲：结果那一行拿掉，焦点仍在框里
  await p.locator(`.reextract ${SEL.compare}`).click()
  await p.locator('.reextract input[inputmode="decimal"]').nth(3).click()
  await p.keyboard.type('25')
  // @spec SMT-SITE-030
  check('keyboard: typing after a comparison withdraws the result without moving the focus',
    (await active()) === 'INPUT:n:panel' && (await p.locator('.reextract input[inputmode="decimal"]').nth(3).inputValue()) === '25' && !/一致|差异/.test(await p.locator('.reextract .reextract-result').innerText()), await active())
  // 行上的「显示原值」：回车之后焦点还在这个按钮上，再按一次就藏回去
  await p.locator('.status-card [data-action="show-row"]').focus()
  await p.keyboard.press('Enter')
  const f1 = await active()
  const shown1 = await p.locator('.status-card [data-action="show-row"]').getAttribute('aria-pressed')
  await p.keyboard.press('Enter')
  const f2 = await active()
  const shown2 = await p.locator('.status-card [data-action="show-row"]').getAttribute('aria-pressed')
  // 面板里的那个同理
  await p.locator('.reextract [data-action="show-row-panel"]').focus()
  await p.keyboard.press('Enter')
  const f3 = await active()
  const shown3 = await p.locator('.status-card [data-action="show-row"]').getAttribute('aria-pressed')
  // @spec SMT-SITE-030
  check('keyboard: Enter on "show original" keeps the focus on that button (on the row and in the panel); a second Enter hides the numbers again',
    f1 === 'BUTTON:show-row:row' && shown1 === 'true' && f2 === 'BUTTON:show-row:row' && shown2 === 'false' && f3 === 'BUTTON:show-row-panel:panel' && shown3 === 'true', `${f1} ${shown1} → ${f2} ${shown2} → ${f3} ${shown3}`)
})

// 作品页几节之间的接线：投票的焦点与两处联动、候选盲复录里逐字输入、切语言。显式传递改错了，最常见的样子就是「点了没反应」「焦点掉了」「切完少了一样」
segment('work page: focus and links between sections', async (s) => {
  const p = await s.page()
  await open(p, fixA())
  await p.waitForSelector('.status-card ul.said')
  const active = () => p.evaluate(() => { const a = document.activeElement; return a ? `${a.getAttribute('data-op') ?? a.getAttribute('data-field') ?? a.className} in ${a.closest('[role="group"]')?.getAttribute('aria-label') ?? a.closest('section.card')?.className ?? '-'}` : 'none' })
  const group = p.locator('.status-card [role="group"][aria-label^="tag:"]').first()
  const subject = await group.getAttribute('aria-label')
  await group.locator('button[data-op="endorse"]').focus()
  await p.keyboard.press('Enter')
  const f1 = await active()
  const voted = (await payloadOf(p)).items.map((i) => `${i.op} ${i.subject}`).join()
  await p.keyboard.press('Enter')
  const f2 = await active()
  check('votes: pressing a vote button from the keyboard keeps the focus on the same option of the same group, both when voting and when withdrawing',
    f1 === `endorse in ${subject}` && f2 === f1 && voted === `endorse ${subject}` && (await p.locator('textarea.json').count()) === 0, `${f1} → ${f2}; ${voted}`)
  const { real, rows } = realExport()
  const community = rows.flatMap((r) => Object.values(r.seed.slots).flat().filter((v) => v.source === 'community').map((v) => ({ work: r.work_id, key: v.key })))[0]
  await open(p, `${url.real}/#/w/${encodeURIComponent(community.work)}`)
  const left = p.locator(`.frames .frame-chip[data-key="${community.key}"]`)
  const right = p.locator(`.status-card [role="group"][aria-label="tag:${community.key}"]`)
  await left.waitFor()
  await right.locator(SEL.dispute).click()
  await right.locator('input.reason').click()
  await p.keyboard.type('adults only')
  const f3 = await active()
  check('votes: a reason typed character by character on the right shows up in the groups as it is typed, and the focus stays in the box',
    (await left.locator('input.reason').inputValue()) === 'adults only' && (await right.locator('input.reason').inputValue()) === 'adults only' && f3 === `reason in tag:${community.key}`, f3)
  const cand = JSON.parse(readFileSync(join(real, 'candidates.json'), 'utf8'))
  await open(p, `${url.real}/#/w/${encodeURIComponent(Object.keys(cand.works)[0])}`)
  await p.waitForSelector('.candidates li.cand')
  const li = p.locator('.candidates li.cand').first()
  await li.locator('button[data-action="reextract"]').click()
  await li.locator('button[data-action="compare"]').click()
  await li.locator('input[data-field="value"]').click()
  await p.keyboard.type('-1.4')
  const f4 = await active()
  check('candidates: typing into the blind copy character by character withdraws the earlier comparison without moving the focus',
    f4.startsWith('value in card candidates') && (await li.locator('input[data-field="value"]').inputValue()) === '-1.4' && (await li.locator('[data-result]').count()) === 0, f4)
  await setLocale(p, 'en')
  await p.waitForSelector('.candidates li.cand input[data-field="value"]')
  check('candidates: switching the language keeps an opened blind copy and what was typed into it', (await p.locator('.candidates li.cand').first().locator('input[data-field="value"]').inputValue()) === '-1.4')
  await setLocale(p, 'zh')
  // 三个下拉（度量、哪边更好、方向）与数字格一样：比对之后改了，旧的比对结果就作废
  await p.waitForSelector('.candidates li.cand input[data-field="value"]')
  const stale = []
  for (const [i, value] of [[0, 'smd'], [1, 'false'], [2, 'favours']]) {
    await li.locator('button[data-action="compare"]').click()
    const before = await li.locator('[data-result]').count()
    const box = li.locator('.reextract select').nth(i)
    await box.selectOption((await box.inputValue()) === value ? '' : value)
    stale.push(`${before}→${await li.locator('[data-result]').count()}`)
  }
  check('candidates: changing the metric, which side is better, or the direction after a comparison withdraws that comparison', stale.join() === '1→0,1→0,1→0', stale.join())
  await open(p, fixA())
  const chip = p.locator(SEL.fixtureModelChip).first()
  await chip.click()
  const tagBox = p.locator('input[data-focus="newtag"]')
  const filled = await tagBox.inputValue()
  const hint = (await p.locator('fieldset.q small[aria-live="polite"]').innerText()).trim()
  check('model suggestions: clicking one fills the tag box, moves the focus there and writes out the normalised form', filled !== '' && hint.includes(`「${filled.toLowerCase()}」`) && (await tagBox.evaluate((el) => el === document.activeElement)), `${filled} | ${hint}`)
})

// 复录比对之后再改数字：要提交的内容跟着变；刷新不丢复录里填的数
segment('re-extraction draft', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, fixA())
  await p.waitForSelector('.status-card ul.said')
  await p.click(SEL.reextractStart)
  const re = p.locator('.reextract')
  const rin = re.locator('input[inputmode="decimal"]')
  await re.locator('select').nth(0).selectOption('smd')
  await rin.nth(0).fill('-0.42'); await rin.nth(1).fill('-0.71'); await rin.nth(2).fill('-0.13'); await rin.nth(3).fill('212'); await rin.nth(4).fill('0.004')
  await re.locator('select').nth(1).selectOption('false')
  await re.locator('select').nth(2).selectOption('favours')
  await re.locator(SEL.compare).click()
  const review = async () => (await payloadOf(p).catch(() => ({ items: [] }))).items.find((i) => i.kind === 'review' && i.subject === 'row:o1') ?? null
  const matched = await review()
  await rin.nth(0).fill('-9.9')
  const edited = await review()
  const panelText = await re.innerText()
  // @spec SMT-SITE-031
  check('re-extraction: editing a number after a matching comparison withdraws the endorsement from what will be submitted',
    matched?.op === 'endorse' && edited === null && !panelText.includes('一致：将作为'), `before=${matched?.op} after=${JSON.stringify(edited)}`)
  await p.reload()
  await p.waitForSelector('.status-card ul.said')
  await settled(p)
  const boxAfter = await p.locator('.reextract input[inputmode="decimal"]').nth(0).inputValue().catch(() => '(no panel)')
  // @spec SMT-SITE-031
  check('re-extraction: after a reload the panel holds the edited number, not the earlier matching state', boxAfter === '-9.9' && (await review()) === null && !(await p.locator('.reextract').innerText()).includes('一致：将作为'), `box=${boxAfter}`)
  // 刚打开复录、填了数还没比对就刷新：填的数还在
  await p.locator(`.reextract ${SEL.cancel}`).click()
  await p.click(SEL.reextractStart)
  await p.locator('.reextract input[inputmode="decimal"]').nth(3).fill('77')
  await p.locator('.reextract select').nth(0).selectOption('or')
  await p.reload()
  await p.waitForSelector('.status-card ul.said')
  await settled(p)
  const nAfter = await p.locator('.reextract input[inputmode="decimal"]').nth(3).inputValue().catch(() => '(no panel)')
  const metricAfter = await p.locator('.reextract select').nth(0).inputValue().catch(() => '(no panel)')
  // @spec SMT-SITE-031
  check('re-extraction: a panel that was opened and filled but not yet compared survives a reload', nAfter === '77' && metricAfter === 'or', `n=${nAfter} metric=${metricAfter}`)
})

// 索引列着、服务器上却没有的旁路分片：没取到，不是没有；就地再取一次，草稿不丢；刷新也不丢
segment('side shard listed but absent', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await p.route('**/suggestions/*.jsonl', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await p.route('**/neighbors/*.jsonl', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await open(p, sideShardWorkUrl())
  await p.waitForFunction(() => !document.querySelector('.ledger-suggestions')?.textContent?.startsWith('…'))
  const lt = await p.locator('.ledger-suggestions').innerText()
  const ft = await p.locator('.frames').innerText()
  // @spec SMT-SITE-019
  check('side files: a shard the index lists but the server does not have is "not fetched", not "none"',
    lt.includes('没取到') && !lt.includes('没有给这篇') && ft.includes('没取到') && !ft.includes('还没有这一篇'), `${lt.replace(/\n/g, ' | ')} ‖ ${ft.replace(/\n/g, ' | ').slice(0, 160)}`)
})

segment('side retry', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  let asked = 0
  p.on('request', (r) => { if (/\/suggestions\/[^/]+\.jsonl/.test(r.url())) asked++ })
  await p.route('**/suggestions/*.jsonl', (route) => route.fulfill({ status: 500, body: 'boom' }))
  await open(p, sideShardWorkUrl())
  // 等导出取完：取完时页面会自己整页重画并重取旁路文件——要是在那之前就点按钮，按钮坏了也看不出来
  await p.waitForFunction(() => !!document.querySelector('.card.form') && !document.querySelector('[data-export-gap]'), null, { timeout: 15000 })
  await p.waitForFunction(() => document.querySelector('.ledger-suggestions')?.textContent?.includes('没取到'))
  await p.fill('input[data-focus="newtag"]', 'retry keeps my draft')
  await p.keyboard.press('Enter')
  // 敲了一半、还没加入的标签
  await p.fill('input[data-focus="newtag"]', 'half typed')
  const failed = await p.locator('.ledger-suggestions').innerText()
  const hasRetry = (await p.locator('.ledger-suggestions [data-action="retry-side"]').count()) === 1
  await p.unroute('**/suggestions/*.jsonl')
  // 放行之后先等一拍：没有人点按钮，页面不会自己去重取
  // 固定等待（留着的原因）：要证明的是「这段时间里什么都没发生」，没有可以等的事件
  await sleep(700)
  const idle = { asked, chips: await p.locator('.ledger-suggestions button.chip.model').count(), text: await p.locator('.ledger-suggestions').innerText() }
  if (hasRetry) { await p.locator('.ledger-suggestions [data-action="retry-side"]').focus(); await p.keyboard.press('Enter') }
  await p.waitForSelector('.ledger-suggestions button.chip.model').catch(() => {})
  await settled(p)
  // @spec SMT-SITE-026
  check('side files: "try again" refetches in place and the draft is still there; the message no longer only says to reload',
    hasRetry && !failed.includes('刷新页面再试') && (await p.locator('.ledger-suggestions button.chip.model').count()) > 0 && (await p.locator('ul.newtags li').count()) === 1,
    `retry=${hasRetry} tags=${await p.locator('ul.newtags li').count()} ‖ ${failed.replace(/\n/g, ' | ')}`)
  // @spec SMT-SITE-026
  check('side files: nothing is refetched until "try again" is pressed, and pressing it asks for the missing part again',
    idle.chips === 0 && idle.text.includes('没取到') && asked > idle.asked, `before click: chips=${idle.chips} requests=${idle.asked}; after: requests=${asked}`)
  // @spec SMT-SITE-026
  check('side files: text typed into the add-tag box but not yet added survives "try again"', (await p.locator('input[data-focus="newtag"]').inputValue()) === 'half typed', await p.locator('input[data-focus="newtag"]').inputValue())
  const focus = await p.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? (a.closest('section.card')?.className ?? a.tagName) : 'BODY' })
  // @spec SMT-SITE-030
  check('keyboard: after "try again" the focus is on the section that was refetched, not at the top of the page', focus.includes('model'), focus)
  await p.reload()
  await p.waitForSelector('.card.form')
  await settled(p)
  // @spec SMT-SITE-026
  check('draft: reloading the page keeps the draft', (await p.locator('ul.newtags li').count()) === 1 && (await p.locator('ul.newtags').innerText()).includes('retry keeps my draft') && (await p.locator('.submit').innerText()).includes('1 条断言'), (await p.locator('.submit').innerText()).slice(0, 80))
})

// 出版社链接的尾巴不算进 DOI；贴标题先查本站
segment('lookup', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, `${url.fixture}/#/`)
  await p.waitForSelector('ul.shelf li')
  const ask = async (raw) => { await p.fill('input[data-focus="entry"]', raw); await p.click('button[data-focus="go"]'); return p.locator('.panel.result').innerText() }
  let r = await ask('https://publisher.example/cdsr/doi/10.1234/Fixture-A/full')
  // @spec SMT-SITE-020
  check('lookup: a publisher link with a page suffix after the DOI finds the work already in the export and says what was dropped',
    r.includes('导出里已有这篇的名片') && r.includes('10.1234/fixture-a') && !r.includes('fixture-a/full') && r.includes('/full') && (await p.locator('.panel.result a[href="#/w/doi%3A10.1234%2Ffixture-a"]').count()) === 1, r.replace(/\n/g, ' | '))
  r = await ask('https://publisher.example/doi/10.9999/not-here/epdf')
  // @spec SMT-SITE-020
  check('lookup: for a work not in the export, the links to ask and to annotate use the DOI without the page suffix',
    r.includes('还没有这篇') && (await p.locator('.panel.result a[href="#/w/doi%3A10.9999%2Fnot-here"]').count()) === 1, r.replace(/\n/g, ' | '))
  r = await ask('10.9999/journal/part.7')
  // @spec SMT-SITE-020
  check('lookup: slashes inside a DOI that was pasted as a DOI are kept', (await p.locator('.panel.result a[href="#/w/doi%3A10.9999%2Fjournal%2Fpart.7"]').count()) === 1, r.replace(/\n/g, ' | '))
  r = await ask('a fixture trial of thing x in CHILDREN')
  // @spec SMT-SITE-027
  check('lookup: a pasted title is first looked up among the works already on the site',
    (await p.locator('.panel.result [data-local-hits] a[href="#/w/doi%3A10.1234%2Ffixture-a"]').count()) === 1 && (await p.locator('button[data-focus="search"]').isVisible()), r.replace(/\n/g, ' | '))
  const privacy = await p.locator('.panel.result .privacy').innerText()
  // @spec SMT-SITE-027
  check('lookup: the note beside "search candidates" says the pasted text is sent, not "the identifier"', privacy.includes('这段文字') && !privacy.includes('这个编号'), privacy)
})

// 表单：入库会拒的行先拦住；缺位置说清哪一栏；超过每个 issue 的上限先拦
segment('form gates', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, emptyWork())
  await p.waitForSelector('.card.form')
  await p.fill('input[data-focus="outcome"]', 'ISI')
  await p.check('input#direction-favours')
  let it = await p.locator('.card.issues').innerText()
  // @spec SMT-SITE-022
  check('form: a result row without a location is reported as such, not as "study design needs a location"',
    it.includes('结果行') && it.includes('原文位置') && !it.includes('选了研究设计') && !it.includes('最多到'), it.replace(/\n/g, ' | '))
  await p.check('input#design-rct')
  it = await p.locator('.card.issues').innerText()
  const lines = it.split('\n').filter((l) => l.includes('原文位置'))
  // @spec SMT-SITE-022
  check('form: with both locations missing there are two different messages, none repeated, none promising "pending at most"',
    lines.length === 2 && new Set(lines).size === 2 && it.includes('选了研究设计就要写原文位置') && !it.includes('最多到') && (await p.locator('.submit button.primary').isDisabled()), it.replace(/\n/g, ' | '))
  await p.fill(SEL.designLocator, 'Methods para 2')
  await p.fill(SEL.rowLocator, 'Table 3')
  await p.click('details.numbers summary')
  await p.selectOption('details.numbers select', 'smd')
  const nums = p.locator('details.numbers input[inputmode="decimal"]')
  await nums.nth(0).fill('-0.74'); await nums.nth(1).fill('0.5'); await nums.nth(2).fill('-0.61')
  await p.check('input#hib-false')
  const ctxInputs = p.locator('details.numbers .grid3').nth(1).locator('input')
  await ctxInputs.nth(0).fill('placebo'); await ctxInputs.nth(2).fill('8 weeks')
  it = await p.locator('.card.issues').innerText()
  const blockedCi = await p.locator('.submit button.primary').isDisabled()
  await nums.nth(1).fill('-0.9'); await nums.nth(3).fill('-3')
  const blockedN = await p.locator('.submit button.primary').isDisabled()
  await nums.nth(3).fill('120'); await nums.nth(4).fill('1.7')
  const blockedP = await p.locator('.submit button.primary').isDisabled()
  // @spec SMT-SITE-021
  check('form: a row the intake would reject (inverted interval, bad n, bad p) is blocked before submitting, and the page says the whole row would be rejected',
    blockedCi && blockedN && blockedP && it.includes('整行') && it.includes('拒'), `ci=${blockedCi} n=${blockedN} p=${blockedP} ‖ ${it.replace(/\n/g, ' | ')}`)
  await nums.nth(4).fill('0.01')
  const eff = (await payloadOf(p)).items.find((i) => i.kind === 'row')?.payload.effect
  // @spec SMT-SITE-021
  check('form: once corrected the row can be submitted and the payload carries the corrected numbers',
    !(await p.locator('.submit button.primary').isDisabled()) && eff?.ci_low === -0.9 && eff.ci_high === -0.61 && eff.n === 120 && eff.p_value === 0.01 && (await p.locator('.card.issues').innerText()).includes('没有问题'), JSON.stringify(eff))
})

segment('issue limit', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, `${url.empty}/#/w/doi%3A10.1000%2Fblind2`)
  await p.waitForSelector('.card.form')
  const max = JSON.parse(readFileSync(join(site, '..', 'config', 'smt.config.json'), 'utf8')).abuse.max_assertions_per_issue
  const add = async (n, from) => { for (let i = from; i < from + n; i++) { await p.fill('input[data-focus="newtag"]', `limit tag ${i}`); await p.keyboard.press('Enter') } }
  await add(max, 0)
  const atLimit = !(await p.locator('.submit button.primary').isDisabled()) && (await p.locator('.card.issues').innerText()).includes('没有问题')
  await add(1, max)
  const it = await p.locator('.card.issues').innerText()
  // @spec SMT-SITE-024
  check('form: more assertions than one issue may carry are blocked before submitting; exactly the limit is fine',
    atLimit && (await p.locator('.submit button.primary').isDisabled()) && it.includes(`${max} 条`) && it.includes('分几次'), `atLimit=${atLimit} ‖ ${it.replace(/\n/g, ' | ')}`)
})

// 几处文字
segment('wording', async (s) => {
  const p = await s.faultPage({ timeout: 5000 })
  await open(p, fixA())
  await p.waitForSelector('.status-card ul.said')
  await p.click('details.more:not(.numbers) summary')
  const opts = (await p.locator('details.more:not(.numbers) select option').allInnerTexts()).join(' | ')
  // @spec SMT-SITE-028
  check('wording: the facet options are in the interface language', opts.includes('儿童') && opts.includes('安慰剂') && !/children|placebo/.test(opts), opts.slice(0, 200))
  await p.fill('input[data-focus="newtag"]', 'adhd')
  let hint = await p.locator('fieldset.q small.hint.block').first().innerText()
  // @spec SMT-SITE-028
  check('wording: adding a tag the work already carries says so, with its current state', hint.includes('这篇已经有这个标签（现在是「有」）') && !hint.includes('待定') && !hint.includes('争议'), hint)
  await p.fill('input[data-focus="newtag"]', 'x'.repeat(300))
  hint = await p.locator('fieldset.q small.hint.block').first().innerText()
  // @spec SMT-SITE-028
  check('wording: a tag that is too long is called too long, with the limit', hint.includes('太长') && hint.includes('100') && !hint.includes('为空'), hint)
  await p.click(SEL.reextractStart)
  const re = p.locator('.reextract')
  await re.locator('select').nth(0).selectOption('smd')
  await re.locator('input[inputmode="decimal"]').nth(0).fill('-0.5')
  await re.locator(SEL.compare).click()
  const diff = await re.locator('p.warn').last().innerText()
  // @spec SMT-SITE-028
  check('wording: differing fields of a re-extraction are named in the interface language', diff.includes('点估计') && diff.includes('样本量') && !/\b(value|ci_low|p_value|higher_is_better)\b/.test(diff), diff)
})

// 窄屏
segment('narrow screen', async (s) => {
  const { real } = realExport()
  const nRows = JSON.parse(readFileSync(join(real, 'neighbors.json'), 'utf8')).shards.flatMap((sh) => readFileSync(join(real, sh.path), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
  const wide = [...nRows].sort((a, b) => b.map.o.length - a.map.o.length)[0]
  for (const width of [375, 320]) {
    const mctx = await s.context({ viewport: { width, height: 667 }, isMobile: true, hasTouch: true, locale: 'zh-CN' })
    const p = await s.pageIn(mctx)
    p.setDefaultTimeout(8000)
    const over = async () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    try {
      await open(p, `${url.real}/#/w/${encodeURIComponent(wide.work_id)}`)
      await p.waitForSelector('table.frame-map')
      const work = await over()
      const tableScrolls = await p.evaluate(() => { const b = document.querySelector('table.frame-map')?.parentElement; return !!b && getComputedStyle(b).overflowX === 'auto' && b.scrollWidth >= b.clientWidth })
      await open(p, `${url.real}/#/about`)
      const about = await over()
      await open(p, `${url.real}/#/`); await p.waitForSelector('ul.shelf li')
      const home = await over()
      // @spec SMT-SITE-023
      check(`narrow screen (${width}px): the work page with a matrix, the rules page and the home page do not scroll sideways; the matrix scrolls inside its own box`,
        work <= 1 && about <= 1 && home <= 1 && tableScrolls, `overflow px: work=${work} about=${about} home=${home} tableScrolls=${tableScrolls} (${wide.map.i.length}×${wide.map.o.length})`)
      // 标签页：标签是一个很长、中间没有空格的词（真实的例子是长的化学名；再加一个 90 个字符的）
      const tagOver = []
      for (const tag of ['methylenedioxymethamphetamine-assisted psychotherapy', 'x'.repeat(90)]) {
        await open(p, `${url.real}/#/t/${encodeURIComponent(tag)}`); await p.waitForSelector('.page.tag .page-head h2')
        tagOver.push(await over())
      }
      // @spec SMT-SITE-023
      check(`narrow screen (${width}px): the page of a tag that is one long word without spaces does not scroll sideways`, tagOver.every((n) => n <= 1), `overflow px: ${tagOver.join(', ')}`)
    } catch (e) { check(`narrow screen (${width}px): ran to the end`, false, String(e?.message ?? e).split('\n')[0]) }
    await mctx.close()
  }
})

// 本地预览：说明文档里写的那条命令真的把页面开起来
segment('local preview', async (s) => {
  const { spawn } = await import('node:child_process')
  const repo = join(site, '..')
  const readme = readFileSync(join(repo, 'README.md'), 'utf8')
  const scripts = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).scripts
  const cmd = scripts['site:serve'] ?? ''
  let served = '', out = ''
  if (cmd.startsWith('node ')) {
    const child = spawn(process.execPath, [...cmd.slice(5).split(' '), '--port', '0'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] })
    // 等它打印出地址，最多等 5 秒（等的是输出这件事，不是固定的时间）
    await new Promise((ok) => {
      const giveUp = setTimeout(ok, 5000)
      child.stdout.on('data', (d) => { out += String(d); if (/http:\/\/127\.0\.0\.1:\d+/.test(out)) { clearTimeout(giveUp); ok() } })
    })
    served = out.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] ?? ''
    if (served) {
      const p = await s.faultPage()
      try {
        await open(p, `${served}/#/`)
        await p.waitForSelector('ul.shelf li', { timeout: 15000 })
        // @spec SMT-SITE-025
        check('local preview: the documented command serves the built page with its data', (await p.locator('.shelf-card').innerText()).includes('篇') && readme.includes('pnpm site:serve'), served)
      } catch (e) { check('local preview: the page opens', false, String(e?.message ?? e).split('\n')[0]) }
      // 只听本机：打印的地址是回环地址；从这台机器的非回环地址连同一个端口，连不上
      const { networkInterfaces } = await import('node:os')
      const { connect } = await import('node:net')
      const port = Number(served.split(':').pop())
      const outside = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address)
      const reachable = (host) => new Promise((ok) => {
        const s = connect({ host, port })
        const done = (v) => { s.destroy(); ok(v) }
        s.setTimeout(1500, () => done(false)); s.on('connect', () => done(true)); s.on('error', () => done(false))
      })
      const loopback = await reachable('127.0.0.1')
      const leaked = []
      for (const host of outside) if (await reachable(host)) leaked.push(host)
      // 这台机器没有非回环地址时连不了外面那一侧：退而核对服务监听的地址就是回环地址（lsof / ss 不一定有，读它自己的启动参数）
      const listenLine = readFileSync(join(site, 'serve.mjs'), 'utf8').split('\n').find((l) => l.includes('server.listen(')) ?? ''
      // @spec SMT-SITE-025
      check('local preview: it listens on this machine only (reachable on the loopback address, refused on the machine\'s other addresses)',
        loopback && leaked.length === 0 && /server\.listen\(port, '127\.0\.0\.1'/.test(listenLine), `loopback=${loopback} other addresses tried=${outside.length} reachable=${leaked.length}`)
    }
    child.kill()
  }
  // @spec SMT-SITE-025
  check('local preview: README names one command to look at the page locally, and package.json has it', readme.includes('pnpm site:serve') && cmd.startsWith('node ') && served !== '', `script=${cmd || '(none)'} out=${out.trim().slice(0, 80)}`)
})

// 3 无导出
segment('no export', async (s) => {
  const p = await s.page()
  let t
  const errsBefore = consoleErrors.length
  await open(p, `${url.nodata}/#/`)
  t = await text(p)
  // @spec SMT-SITE-011
  check('no export: empty shelf, no crash', t.includes('本站还没有发布导出'))
  await s.shot(p, '09-home-noexport.png')
  noexportErrs = consoleErrors.slice(errsBefore)
})

const realErrors = () => consoleErrors.filter((e) => !expected404(e, { noExport: url.nodata, listed: roots.listed }))
// 每条消息前面带着出处的段名（台面记的）：这一条不过时，单跑括号里那一段
segment('console', async () => {
  // @spec SMT-SITE-011
  check('console: no script errors', realErrors().length === 0, realErrors().join(' || ').slice(0, 800))
}, { always: true })

// ── 开跑 ──
if (args.list) {
  console.log(runner.names().join('\n'))
  process.exit(0)
}
const unknown = runner.unknown(args.only)
if (unknown.length > 0) {
  console.error(`不认识的段名：${unknown.map((name) => name || '（--only 后面没有写段名）').join('、')}\n有这些段：\n  ${runner.names().join('\n  ')}`)
  process.exit(2)
}
if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'export', 'v1', 'manifest.json'))) {
  console.error('先运行 pnpm export && pnpm site:build（需要 site/dist 与其中的 export/v1）')
  process.exit(2)
}
roots = await openRoots(dist)
Object.assign(url, roots.url)
const browser = await openBrowser({ shots: args.shots, consoleErrors })
const ran = await runner.run(browser.open, args.only)
console.log(`console messages: ${consoleErrors.length}; no-export root: ${noexportErrs === null ? '(not run)' : noexportErrs.length}`)
await browser.close()
roots.close()

// 检查的名字清单：少一条（悄悄跳过了）或多一条（加了没登记）都算不过
const CHECKS = join(here, 'e2e.checks.json')
const actual = runner.checkNames(ran)
const full = args.only === null
const allPassed = runner.results.every((r) => r.ok)
if (args.updateChecks) {
  if (!full || !allPassed) { console.error('--update-checks 只在整套都跑、全部通过时重写名字清单'); process.exit(1) }
  writeFileSync(CHECKS, JSON.stringify(actual, null, 2) + '\n')
  console.log(`已重写 site/test/e2e.checks.json（${runner.results.length} 条检查）`)
}
const nameProblems = checkNameProblems(JSON.parse(readFileSync(CHECKS, 'utf8')), actual, full)
for (const line of nameProblems) console.log(`FAIL check names: ${line}`)
if (nameProblems.length === 0) console.log(`check names: ${full ? '整套' : ran.join('、')} 与 site/test/e2e.checks.json 相同`)
for (const line of runner.report()) console.log(line)
process.exit(allPassed && nameProblems.length === 0 ? 0 : 1)
