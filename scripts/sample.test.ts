/**
 * 冷启动样本：假 OpenAlex 列表 → 名片（摘要为空）+ 模型层建议断言 + sample.json；任何一个主题没问成 ⇒ 不改文件、退出码非零；重跑幂等。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import type { EvidenceAnnotation } from 'scholar-meta'
import { listFiles, loadAssertions, loadWorks } from './lib/store.js'
import { card, fakeOpenAlex, makeTempRepo } from './lib/test-fixtures.js'
import { createOpenAlex } from './lib/openalex.js'
import type { OpenAlex } from './lib/openalex.js'
import { runSample, sampleOf, main } from './sample.js'

// @spec SMT-PRIVACY-003
test('sampleOf：作品键优先 DOI；摘要置空；主主题一条 + 关键词各一条（≤ 5）；模型断言带 model_version、永不计票的 tier', () => {
  const s = sampleOf({ ...card, keywords: ['a', 'b', 'c', 'd', 'e', 'f'] }, { id: 'openalex:T10537', name: 'ADHD' }, '2026-10-31T00:00:00Z', '2026-10-31')!
  assert.equal(s.snapshot.work_id, 'doi:10.1016/j.jad.2020.01.001')
  assert.deepEqual(s.snapshot.aliases, ['openalex:W3001234567', 'pmid:31900000'])
  assert.equal(s.snapshot.card!.abstract, null)
  assert.equal(s.assertions.length, 6)
  assert.deepEqual(s.assertions[0]!.by, { kind: 'model', id: 'openalex-primary-topic', tier: 'model', model_version: '2026-10-31' })
  assert.equal(s.assertions[0]!.subject, 'tag:attention deficit hyperactivity disorder')
  assert.deepEqual(s.assertions[1]!.source, { sample: 'openalex:T10537', form: 'sample/1' })
  assert.equal(s.assertions[1]!.by.id, 'smt-vocab-keywords')
  assert.equal(sampleOf({ ...card, doi: null }, { id: 'x', name: 'x' }, '', '')!.snapshot.work_id, 'openalex:W3001234567')
  assert.equal(sampleOf({ ...card, doi: null, id: null }, { id: 'x', name: 'x' }, '', ''), null)
})

// @spec SMT-PRIVACY-004
test('runSample：写名片与断言、更新 sample.json；重跑不重复、不改时间戳；无网不改文件', async () => {
  const root = makeTempRepo()
  const second = { ...card, id: 'openalex:W2', doi: '10.1000/second', pmid: null, title: 'Second', topics: [], keywords: ['Sleep'] }
  // 第三条是期刊封面之类的记录（paratext），不该进书架
  const cover = { ...card, id: 'openalex:W3', doi: '10.1000/journal', title: 'Journal of Something', publication_type: 'paratext' }
  const oa = fakeOpenAlex('found', [{ ...card, abstract: 'leak' }, second, cover])
  const r = await runSample({ root, openalex: oa, now: () => new Date('2026-10-31T00:00:00Z'), log: () => {} })
  assert.deepEqual([r.offline, r.works], [false, 2])
  const works = loadWorks(root)
  assert.equal(works.size, 2)
  for (const w of works.values()) assert.equal(w.card!.abstract, null)
  const { assertions } = loadAssertions(root)
  assert.ok(assertions.every((a: EvidenceAnnotation) => a.by.kind === 'model' && a.by.tier === 'model'))
  assert.equal(assertions.length, 1 + 1 + 1) // 第一篇主主题 + 1 关键词；第二篇无主题 + 1 关键词
  const sample = JSON.parse(readFileSync(join(root, 'data', 'sample.json'), 'utf8'))
  assert.deepEqual(sample.topics[0].works, ['doi:10.1016/j.jad.2020.01.001', 'doi:10.1000/second'])
  const again = await runSample({ root, openalex: oa, now: () => new Date('2026-11-01T00:00:00Z'), log: () => {} })
  assert.deepEqual([again.works, again.assertions, again.unchanged], [0, 0, true])
  assert.equal(loadAssertions(root).assertions.length, 3)
  assert.equal(JSON.parse(readFileSync(join(root, 'data', 'sample.json'), 'utf8')).generated_at, '2026-10-31T00:00:00.000Z') // 书架没变 ⇒ 不改时间戳
  const logs: string[] = []
  const off = await runSample({ root, openalex: fakeOpenAlex('error', null), log: (s) => logs.push(s) })
  assert.equal(off.offline, true)
  assert.ok(logs.some((l) => /没问成/.test(l)))
  // 入口：外部索引不通 ⇒ 退出码非零（注入一个必然失败的取数函数，不联网）。入口会往标准输出写一行提示；测试进程的标准输出同时是
  // 测试运行器收结果的通道，机器忙的时候这一行会把通道里的帧冲坏（整个文件报「Unable to deserialize cloned data」），所以这里先把它接住。
  const said: string[] = []
  const keep = console.log
  const keepError = console.error
  console.log = (...args: unknown[]) => { said.push(args.join(' ')) }
  console.error = () => {}
  const down: typeof fetch = async () => { throw new TypeError('fetch failed') }
  try { assert.equal(await main(['--root', root], { OPENALEX_API_KEY: undefined }, down), 1) } finally { console.log = keep; console.error = keepError }
  assert.ok(said.some((l) => /没问成/.test(l)))
})

/** 仓里每个文件的内容哈希（相对路径 → 哈希），用来逐文件比「有没有被改」 */
const tree = (root: string): Record<string, string> =>
  Object.fromEntries(listFiles(root).map((file) => [relative(root, file), createHash('sha256').update(readFileSync(file)).digest('hex')]))

// @spec SMT-PRIVACY-004
test('runSample：外部索引没问成 ⇒ 仓里逐文件哈希不变（空仓头一次请求、头一次成了后一次没成、已有书架后再跑）', async () => {
  const second = { ...card, id: 'openalex:W2', doi: '10.1000/second', pmid: null, title: 'Second', topics: [], keywords: ['Sleep'] }
  /** 头一次（被引最高）回 top，后一次（近两年）回 recent；null ⇒ 没问成 */
  const oa = (top: typeof card[] | null, recent: typeof card[] | null): OpenAlex => ({
    ...fakeOpenAlex('found'),
    async listCards(filter: string) { return filter.includes('publication_year') ? recent : top },
  })
  const at = () => new Date('2026-10-31T00:00:00Z')
  const offline = async (root: string, openalex: OpenAlex) => {
    const before = tree(root)
    assert.ok(Object.keys(before).length > 0) // 比的不是两棵空树
    const logs: string[] = []
    const r = await runSample({ root, openalex, now: at, log: (s) => logs.push(s) })
    assert.deepEqual([r.offline, r.works, r.assertions], [true, 0, 0])
    assert.ok(logs.some((l) => /没问成/.test(l)))
    assert.deepEqual(tree(root), before)
  }
  // 空仓，头一次请求就没问成
  await offline(makeTempRepo(), oa(null, [card]))
  // 空仓，头一次请求回来了两篇，后一次没问成：前面取到的也不写
  await offline(makeTempRepo(), oa([card, second], null))
  // 已有书架：先成功跑一次，再各失败一次，文件与成功那次之后逐字节相同
  const root = makeTempRepo()
  const ok = await runSample({ root, openalex: oa([card], [second]), now: at, log: () => {} })
  assert.deepEqual([ok.offline, ok.works], [false, 2])
  await offline(root, oa(null, null))
  await offline(root, oa([card, { ...second, doi: '10.1000/third', id: 'openalex:W3' }], null))
})

// @spec SMT-PRIVACY-005
test('runSample：两个主题、第二个没问成 ⇒ 第一个主题的文件也不改、日志如实；入口退出码非零', async () => {
  const second = { ...card, id: 'openalex:W2', doi: '10.1000/second', pmid: null, title: 'Second', topics: [], keywords: ['Sleep'] }
  const seeds = { filters: 'has_doi:true', topics: [{ id: 'openalex:T1', name: 'First', take: 2, recent: 1 }, { id: 'openalex:T2', name: 'Second', take: 2, recent: 1 }] }
  const twoTopics = (): string => {
    const root = makeTempRepo()
    writeFileSync(join(root, 'config', 'seeds.json'), JSON.stringify(seeds))
    return root
  }
  /** 第一个主题两次请求都回得来；第二个主题在 failOn 指的那一次请求没问成 */
  const oa = (failOn: 'top' | 'recent'): OpenAlex => ({
    ...fakeOpenAlex('found'),
    async listCards(filter: string) {
      const recent = filter.includes('publication_year')
      if (filter.includes('primary_topic.id:T2') && recent === (failOn === 'recent')) return null
      return recent ? [second] : [card]
    },
  })
  const at = () => new Date('2026-10-31T00:00:00Z')
  for (const failOn of ['top', 'recent'] as const) {
    // 空仓：第一个主题取到了两篇，第二个主题没问成
    const root = twoTopics()
    const before = tree(root)
    const logs: string[] = []
    const r = await runSample({ root, openalex: oa(failOn), now: at, log: (s) => logs.push(s) })
    assert.deepEqual([r.offline, r.works, r.assertions], [true, 0, 0], failOn)
    assert.deepEqual(tree(root), before, `第二个主题（${failOn}）没问成时，第一个主题的文件被改了`)
    assert.ok(logs.some((l) => /没问成/.test(l) && l.includes('openalex:T2')), '日志要说明哪个主题没问成')
    assert.ok(!logs.some((l) => /新增/.test(l)))
  }
  // 入口：注入的取数函数对第二个主题回 503 ⇒ 退出码非零，仓里一个文件都不改（不联网）
  const root = twoTopics()
  const before = tree(root)
  const work = { id: 'https://openalex.org/W1', title: 'T', doi: 'https://doi.org/10.1/x', publication_year: 2020 }
  const f: typeof fetch = async (input) => (decodeURIComponent(String(input)).includes('primary_topic.id:T2')
    ? new Response('unavailable', { status: 503 })
    : new Response(JSON.stringify({ results: [work] }), { status: 200 }))
  const said: string[] = []
  const keepLog = console.log
  const keepError = console.error
  console.log = (...args: unknown[]) => { said.push(args.join(' ')) }
  console.error = () => {}
  let code: number
  try { code = await main(['--root', root], { OPENALEX_API_KEY: undefined }, f) } finally { console.log = keepLog; console.error = keepError }
  assert.notEqual(code, 0)
  assert.ok(said.some((l) => /没问成/.test(l)))
  assert.deepEqual(tree(root), before)
  // 对照：两个主题都问成了 ⇒ 退出码 0，书架写了两个主题
  const ok: typeof fetch = async () => new Response(JSON.stringify({ results: [work] }), { status: 200 })
  console.log = () => {}
  try { code = await main(['--root', root], { OPENALEX_API_KEY: undefined }, ok) } finally { console.log = keepLog }
  assert.equal(code, 0)
  assert.equal(JSON.parse(readFileSync(join(root, 'data', 'sample.json'), 'utf8')).topics.length, 2)
})

// @spec SMT-PRIVACY-002
test('OpenAlex 封装：列表请求带 select 不带摘要列；非 2xx / 坏正文 ⇒ null；带 key 时只进 Authorization 头', async () => {
  const seen: Array<{ url: string; auth: string | undefined }> = []
  const f: typeof fetch = async (input, init) => {
    const url = String(input)
    seen.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.authorization })
    if (url.includes('bad')) return new Response('oops', { status: 500 })
    if (url.includes('weird')) return new Response('{"nope":1}', { status: 200 })
    if (url.includes('/works/doi:')) return new Response(JSON.stringify({ id: 'https://openalex.org/W1', title: 'T', doi: 'https://doi.org/10.1/x', abstract_inverted_index: { leak: [0] } }), { status: 200 })
    return new Response(JSON.stringify({ results: [{ id: 'https://openalex.org/W1', title: 'T', doi: 'https://doi.org/10.1/x', abstract_inverted_index: { leak: [0] } }] }), { status: 200 })
  }
  const oa = createOpenAlex({ fetch: f, apiKey: 'k' })
  const cards = await oa.listCards('primary_topic.id:T1', 3)
  assert.equal(cards!.length, 1)
  assert.equal(cards![0]!.abstract, null)
  assert.ok(seen[0]!.url.includes('select=') && !seen[0]!.url.includes('abstract') && !/api_key|Bearer/.test(seen[0]!.url))
  assert.equal(seen[0]!.auth, 'Bearer k')
  assert.equal(await oa.listCards('bad', 1), null)
  assert.equal(await oa.listCards('weird', 1), null)
  const found = await oa.fetchCard({ kind: 'doi', value: '10.1/x' })
  assert.ok(found.kind === 'found' && found.card.abstract === null)
})
