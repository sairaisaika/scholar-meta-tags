/**
 * 读摘要的流程：摘要还原、抽查样本可复现、三种回答 → 包（只收词表里的名字、只收摘要里原样出现的数）、
 * 以及完整的一轮（假 OpenAlex）：prepare 写出分批与 READ-ME → 放进回答 → audit → build 出包、删掉摘要、留回执。不出网。
 */
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { validateTagContribution } from 'scholar-meta'
import { alreadyRead, audit, build, discard, prepare, selectWorks } from './abstracts.js'
import { ABSTRACT_KINDS, ABSTRACT_TASKS, MODEL_IDS, abstractFromInverted, auditSample, effectsFile, literalNumbers, mergeByWork, promptVersion, rolesPackage, scoreRoles, vocabNames, vocabText } from './lib/abstract-runs.js'
import type { AbstractKind, AbstractTask } from './lib/abstract-runs.js'
import { loadCandidates } from './lib/candidates.js'
import { FROZEN_WORKS, buildFrozenLedger, makeTempRepo } from './lib/test-fixtures.js'
import { REPO_ROOT, loadVocab } from './lib/store.js'

// @spec SMT-ABSTRACT-002
test('摘要倒排索引按位置还原；抽查样本对同一批输入可复现、只抽有摘要的', () => {
  assert.equal(abstractFromInverted({ trial: [1], A: [0], randomised: [2], trial2: [] }), 'A trial randomised')
  assert.equal(abstractFromInverted(null), '')
  const items = Array.from({ length: 60 }, (_, i) => ({ work_id: `w${String(i).padStart(2, '0')}`, abstract: i % 3 === 0 ? '' : 'x'.repeat(120) }))
  const a = auditSample(items), b = auditSample([...items].reverse())
  assert.deepEqual(a.map((x) => x.work_id), b.map((x) => x.work_id))
  assert.equal(a.length, 40)
  assert.ok(a.every((x) => x.abstract.length >= 100))
})

// @spec SMT-ABSTRACT-003
test('角色回答 → 包：只收词表清单里的名字，对照写成「vs X」，研究对象不接受干预名；空回答与 null 不出条目', () => {
  const vocab = vocabText(loadVocab(REPO_ROOT).concepts)
  assert.equal(vocabNames(vocab).get('Methylphenidate'), 'intervention')
  const sha = { 'doi:10.1000/a': 'a'.repeat(64), 'doi:10.1000/b': 'b'.repeat(64), 'doi:10.1000/c': 'c'.repeat(64) }
  const { pkg, report } = rolesPackage({
    'doi:10.1000/a': { interventions: ['Atomoxetine', 'Atomoxetin'], comparators: ['Methylphenidate', 'Placebo'], population: ['Children', 'Methylphenidate'], outcomes: ['ADHD symptoms'] },
    'doi:10.1000/b': null,
    'doi:10.1000/c': { interventions: [], comparators: [], population: [], outcomes: [] },
  }, vocab, sha, 'claude-haiku-5-5-ptest', '0.6.11')
  assert.deepEqual(pkg.items.map((i) => [i.work_id, i.tags.map((t) => t.tag)]), [['doi:10.1000/a', ['Atomoxetine', 'vs Methylphenidate', 'vs Placebo', 'Children', 'ADHD symptoms']]])
  assert.deepEqual(report.skipped, { 'off_vocabulary:interventions': 1, 'off_vocabulary:population': 1, no_abstract: 1, empty: 1 })
  assert.deepEqual(validateTagContribution(pkg).issues, [])
  // 打分：一边是干预、另一边是对照 ⇒ 角色冲突
  const s = scoreRoles({ x: { interventions: ['A'], comparators: [], population: [], outcomes: [] } }, { x: { interventions: [], comparators: ['A'], population: [], outcomes: [] } })
  assert.equal(s.role_conflicts, '1/1')
})

// @spec SMT-ABSTRACT-004
test('效应量回答 → 候选：数字必须在摘要里原样出现（算出来的不收），形状不对的不收', () => {
  const abs = 'The mean difference was −3.2 (95% CI -5.1 to -1.3; p = .001) among 60 and 60 children; OR 1.8 in 1,204 adults; scores 1.2,3.4.'
  const lit = literalNumbers(abs)
  assert.ok(lit.has(0.001) && lit.has(-3.2) && lit.has(1204) && lit.has(1.8) && !lit.has(1.23) && lit.has(3.4) && !lit.has(-1.8))
  const vocab = vocabText(loadVocab(REPO_ROOT).concepts)
  const e = { outcome: 'ADHD symptoms', comparison: 'vs Placebo', timepoint: null, metric: 'md', value: -3.2, ci_low: -5.1, ci_high: -1.3, n: null, p_value: 0.001, higher_is_better: false, direction: 'favours' }
  const { file, report } = effectsFile({
    'doi:a': [e, { ...e, n: 120 }, { ...e, metric: 'F' }, { ...e, ci_low: -1, ci_high: -5.1 }],
    'doi:d': [{ ...e, metric: 'or', value: -1.8, ci_low: null, ci_high: null }, { ...e, metric: 'or', value: 1.8, ci_low: null, ci_high: null, outcome: 'inattention in boys', comparison: 'Methylphenidate' }],
    'doi:b': [], 'doi:c': null,
  }, { 'doi:a': abs, 'doi:d': abs }, { 'doi:a': 'a'.repeat(64), 'doi:b': 'b'.repeat(64), 'doi:c': 'c'.repeat(64), 'doi:d': 'd'.repeat(64) }, 'claude-haiku-5-5-ptest', vocab)
  assert.deepEqual([file.items.length, report.estimates, report.skipped], [2, 2, { not_literal: 3, metric: 1, outcome_off_vocabulary: 1, no_numbers: 1, no_abstract: 1 }])
  // 结局对不上词表就置空；对照没写 vs 也认，统一写成「vs 名字」
  assert.deepEqual(file.items.find((i) => i.work_id === 'doi:d')!.estimates.map((x) => [x.outcome, x.comparison]), [[null, 'vs Methylphenidate']])
  assert.deepEqual(mergeByWork([{ work_id: 'b', v: 1 }, { work_id: 'a', v: 1 }], [{ work_id: 'b', v: 2 }]), [{ work_id: 'a', v: 1 }, { work_id: 'b', v: 2 }])
})

// @spec SMT-ABSTRACT-001
test('完整一轮（假 OpenAlex）：prepare → 回答 → audit → build；包进 imports/、摘要删掉、回执留下、版本号带提示词哈希', async () => {
  const root = makeTempRepo()
  try {
    cpSync(join(REPO_ROOT, 'prompts'), join(root, 'prompts'), { recursive: true })
    mkdirSync(join(root, 'imports'), { recursive: true })
    const work = (n: number) => ({ work_id: `doi:10.1/x${n}`, aliases: [], card: { id: `openalex:W${n}`, doi: `10.1/x${n}`, title: `Trial ${n}`, year: 2020, publication_type: 'article', abstract: null }, snapshot_at: '2026-01-01T00:00:00Z' })
    writeFileSync(join(root, 'data', 'works', '00.jsonl'), [1, 2, 3].map((n) => JSON.stringify(work(n))).join('\n') + '\n')
    const text = 'Participants were randomly assigned to two groups and followed for twelve weeks in this trial of a new treatment for symptoms.'
    const fakeFetch = (async (url: string) => {
      assert.ok(String(url).startsWith('https://api.openalex.org/works?') && !String(url).includes('@'))
      const ids = String(url).split('openalex:')[1]!.split('|')
      return new Response(JSON.stringify({ results: ids.filter((id) => id !== 'W3').map((id) => ({ id: `https://openalex.org/${id}`, abstract_inverted_index: Object.fromEntries(text.split(' ').map((w, i) => [`${w}${i}`, [i]])) })) }))
    }) as typeof fetch
    const out = join(root, 'local', 'abstract-runs', 'run1')
    const { dir, run } = await prepare(root, 'design', { model: 'claude-haiku-5-5', batch: 2, limit: null, works: null, all: false, out }, fakeFetch)
    assert.deepEqual([run.works, run.with_abstract, run.batches], [3, 2, 2])
    assert.equal(run.version, promptVersion('claude-haiku-5-5', readFileSync(join(root, 'prompts', 'abstract-design.txt'), 'utf8')))
    assert.ok(readFileSync(join(dir, 'READ-ME.md'), 'utf8').includes('batch-audit.json'))
    assert.throws(() => build(root, dir), /还没有回答/)
    writeFileSync(join(dir, 'batch-0-out.json'), JSON.stringify({ 'doi:10.1/x1': 'rct', 'doi:10.1/x2': 'cohort' }))
    writeFileSync(join(dir, 'batch-1-out.json'), JSON.stringify({ 'doi:10.1/x3': 'cant_tell' }))
    writeFileSync(join(dir, 'batch-audit-out.json'), JSON.stringify({ 'doi:10.1/x1': 'rct', 'doi:10.1/x2': 'cross_sectional' }))
    assert.deepEqual(audit(dir, root).score, { judged: 2, tier: '2/2', specific_design: '1/2' })
    const receipt = build(root, dir)
    assert.equal(receipt.written, `imports/smt-abstract-design-${run.version}-001.json`)
    const pkg = JSON.parse(readFileSync(join(root, receipt.written), 'utf8'))
    assert.deepEqual(pkg.items.map((i: { work_id: string; tags: Array<{ tag: string }> }) => [i.work_id, i.tags[0]!.tag]), [['doi:10.1/x1', 'Randomized controlled trial'], ['doi:10.1/x2', 'Cohort study']])
    assert.ok(!JSON.stringify(pkg).includes('randomly assigned'))
    // 摘要删干净了，回答与回执还在
    assert.ok(!readdirSync(dir).some((n) => /^batch-(\d+|audit)\.json$/.test(n)) && existsSync(join(dir, 'receipt.json')) && existsSync(join(dir, 'batch-0-out.json')))
    assert.ok(!readdirSync(dir).some((n) => readFileSync(join(dir, n), 'utf8').includes('randomly')))
    // 同一次运行不能出两次包
    assert.throws(() => build(root, dir), /已经出过包/)
    // 回执只记「有摘要、模型也回答了」的：x3 没取到摘要，下一轮照样会选它
    assert.deepEqual(receipt.read, ['doi:10.1/x1', 'doi:10.1/x2'])
    const opts = { model: 'claude-haiku-5-5', batch: 2, limit: null, works: null, all: false }
    const again = await prepare(root, 'design', { ...opts, out: join(root, 'local', 'abstract-runs', 'run2') }, fakeFetch)
    assert.equal(again.run.works, 1)
    // 回答漏了一篇：停下、摘要留着；放弃这次运行：摘要删掉
    writeFileSync(join(again.dir, 'batch-0-out.json'), JSON.stringify({}))
    assert.throws(() => build(root, again.dir), /漏了 1 篇/)
    assert.ok(existsSync(join(again.dir, 'batch-0.json')))
    // 同一版本再出一次、没有新条目：已有的包一个字节都不动
    const before = readFileSync(join(root, receipt.written!), 'utf8')
    writeFileSync(join(again.dir, 'batch-0-out.json'), JSON.stringify({ 'doi:10.1/x3': 'cant_tell' }))
    assert.deepEqual([build(root, again.dir).written, readFileSync(join(root, receipt.written!), 'utf8') === before], [null, true])
    const third = await prepare(root, 'design', { ...opts, out: join(root, 'local', 'abstract-runs', 'run3') }, fakeFetch)
    assert.deepEqual(discard(root, third.dir).removed.sort(), ['batch-0.json', 'batch-audit.json'])
    // 运行目录必须在 local/ 下；批大小、模型名要合法
    await assert.rejects(prepare(root, 'design', { ...opts, out: join(root, 'imports', 'run') }, fakeFetch), /local/)
    await assert.rejects(prepare(root, 'design', { ...opts, batch: 0, out: join(root, 'local', 'abstract-runs', 'run4') }, fakeFetch), /--batch/)
    await assert.rejects(prepare(root, 'design', { ...opts, model: 'a b', out: join(root, 'local', 'abstract-runs', 'run5') }, fakeFetch), /--model/)
    assert.equal(loadCandidates(root, new Set()).problems.length, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// @spec SMT-HYGIENE-022
test('完整一轮（假 OpenAlex）：效应量这一种——从同议题分组里选（不选分组行自己）、出的是候选数字文件、目录原先没有也写得出、下一轮认得读过', async () => {
  const root = await buildFrozenLedger()
  try {
    cpSync(join(REPO_ROOT, 'prompts'), join(root, 'prompts'), { recursive: true })
    const { WA, WD } = FROZEN_WORKS
    // 夹具仓里 WD 被别的论文的同议题点名，也列在它自己那一行的队列里；WA 的别名只列在自己那一行里——选的是「别人点名的」，不含分组行自己
    assert.deepEqual(selectWorks(root, 'effects'), [WD])
    assert.ok(!selectWorks(root, 'effects').includes('pmid:31900000') && selectWorks(root, 'roles').includes(WA))
    const text = 'In this double-blind trial of adults the mean difference in symptom score at week twelve was -3.2 (95% CI -5.1 to -1.3; p = .001) in favour of the active arm.'
    const inverted: Record<string, number[]> = {}
    text.split(' ').forEach((w, i) => { (inverted[w] ??= []).push(i) })
    const fakeFetch = (async (url: string) => {
      const ids = String(url).split('openalex:')[1]!.split('|')
      return new Response(JSON.stringify({ results: ids.map((id) => ({ id: `https://openalex.org/${id}`, abstract_inverted_index: inverted })) }))
    }) as typeof fetch
    const opts = { model: 'claude-haiku-5-5', batch: 5, limit: null, works: null, all: false }
    const { dir, run } = await prepare(root, 'effects', { ...opts, out: join(root, 'local', 'abstract-runs', 'fx1') }, fakeFetch)
    assert.deepEqual([run.kind, run.model_id, run.works, run.with_abstract, run.batches], ['effects', 'smt-abstract-effects', 1, 1, 1])
    assert.deepEqual((JSON.parse(readFileSync(join(dir, 'batch-0.json'), 'utf8')) as Array<{ work_id: string; abstract: string }>).map((x) => [x.work_id, x.abstract]), [[WD, text]])
    // 这一种要词表清单
    assert.ok(existsSync(join(dir, 'vocab.txt')) && readFileSync(join(dir, 'READ-ME.md'), 'utf8').includes('vocab.txt'))
    const estimate = { outcome: null, comparison: null, timepoint: null, metric: 'md', value: -3.2, ci_low: -5.1, ci_high: -1.3, n: null, p_value: 0.001, higher_is_better: false, direction: 'favours' }
    writeFileSync(join(dir, 'batch-0-out.json'), JSON.stringify({ [WD]: [estimate, { ...estimate, value: -9.9 }] }))
    writeFileSync(join(dir, 'batch-audit-out.json'), JSON.stringify({ [WD]: [estimate] }))
    assert.deepEqual(audit(dir, root).score, { reference_estimates: 1, found: 1, every_number_identical: '1/1', among_found: { metric: '1/1', value: '1/1', ci_low: '1/1', ci_high: '1/1', n: '1/1', p_value: '1/1' }, model_extras: 1 })
    // 候选数字的目录原先不存在：出包时自己建
    const candidates = join(root, 'data', 'model-candidates')
    rmSync(candidates, { recursive: true, force: true })
    assert.ok(!existsSync(candidates))
    const receipt = build(root, dir)
    assert.deepEqual([receipt.model, receipt.written, receipt.report.packaged, receipt.read], ['smt-abstract-effects', `data/model-candidates/smt-abstract-effects-${run.version}.json`, 1, [WD]])
    assert.deepEqual(readdirSync(candidates), [`smt-abstract-effects-${run.version}.json`])
    assert.ok(!existsSync(join(root, 'imports')) || !readdirSync(join(root, 'imports')).some((n) => n.startsWith('smt-abstract-effects-')))
    const file = JSON.parse(readFileSync(join(root, receipt.written!), 'utf8')) as { items: Array<{ work_id: string; estimates: Array<{ value: number }> }> }
    // 摘要里原样出现的那个数收下，没出现的（-9.9）不收；摘要原文不进文件
    assert.deepEqual(file.items.map((i) => [i.work_id, i.estimates.map((e) => e.value)]), [[WD, [-3.2]]])
    assert.ok(!JSON.stringify(file).includes('double-blind trial'))
    assert.ok(!readdirSync(dir).some((n) => /^batch-(\d+|audit)\.json$/.test(n)))
    // 写出来的文件过得了候选数字的读入检查
    const loaded = loadCandidates(root, new Set([WD]))
    assert.deepEqual([loaded.problems, loaded.files.map((f) => [f.model.id, f.model.version, f.items.length])], [[], [['smt-abstract-effects', run.version, 1]]])
    // 下一轮认得读过：靠本机回执认得；回执没了（换了一台机器），靠候选数字文件本身也认得——去的是候选数字的目录，不是 imports/
    assert.deepEqual([...alreadyRead(root, 'effects')], [WD])
    rmSync(join(root, 'local'), { recursive: true, force: true })
    assert.deepEqual([...alreadyRead(root, 'effects')], [WD])
    assert.deepEqual([...alreadyRead(root, 'roles')], [])
    const again = await prepare(root, 'effects', { ...opts, out: join(root, 'local', 'abstract-runs', 'fx2') }, fakeFetch)
    assert.equal(again.run.works, 0)
    // 同一版本再出一次：按作品合并进同一个文件，文件头不动
    const more = await prepare(root, 'effects', { ...opts, works: [WA], out: join(root, 'local', 'abstract-runs', 'fx3') }, fakeFetch)
    writeFileSync(join(more.dir, 'batch-0-out.json'), JSON.stringify({ [WA]: [estimate] }))
    assert.equal(build(root, more.dir).written, receipt.written)
    const merged = JSON.parse(readFileSync(join(root, receipt.written!), 'utf8')) as { items: Array<{ work_id: string }> }
    assert.deepEqual([merged.items.map((i) => i.work_id), { ...merged, items: [] }], [[WA, WD].sort(), { ...file, items: [] }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// @spec SMT-HYGIENE-022
test('读摘要的任务表：加一种任务只在表里加一行，流程不按任务名分支——临时登记第四种任务，准备、抽查、出包照常走完', async () => {
  // 三种任务都在表里；任务名、模型 id 都从表里来
  assert.deepEqual(ABSTRACT_KINDS, ['design', 'roles', 'effects'])
  assert.deepEqual(MODEL_IDS, { design: 'smt-abstract-design', roles: 'smt-abstract-roles', effects: 'smt-abstract-effects' })
  assert.deepEqual(ABSTRACT_KINDS.map((k) => [ABSTRACT_TASKS[k].vocab, ABSTRACT_TASKS[k].select.from, ABSTRACT_TASKS[k].pack.into]), [[false, 'cards', 'package'], [true, 'neighbors', 'package'], [true, 'neighbors', 'candidates']])
  // 流程文件里没有拿任务名去比的分支（用法说明里列出任务名不算）
  const flow = readFileSync(join(REPO_ROOT, 'scripts', 'abstracts.ts'), 'utf8')
  const branches = flow.split('\n').filter((line) => new RegExp(`[!=]==\\s*'(?:${ABSTRACT_KINDS.join('|')})'|'(?:${ABSTRACT_KINDS.join('|')})'\\s*[!=]==|\\bkind\\s*[!=]==`).test(line))
  assert.deepEqual(branches, [], `scripts/abstracts.ts 里按任务名分支了：\n${branches.join('\n')}`)

  // 表里加一行（不改流程的任何一行）：一种只回「是不是综述」的新任务，装成贡献包
  const tasks = ABSTRACT_TASKS as Record<string, AbstractTask>
  const kind = 'review-flag' as AbstractKind
  tasks[kind] = {
    modelId: 'smt-abstract-review-flag', vocab: false, select: { from: 'cards' },
    score: (answers, reference) => ({ same: Object.keys(reference).filter((w) => answers[w] === reference[w]).length, of: Object.keys(reference).length }),
    pack: { into: 'package', build: ({ answers, hashes, version, contract }) => {
      const items = Object.keys(answers).sort().filter((w) => answers[w] === true && hashes[w]).map((w) => ({ work_id: w, tags: [{ tag: 'Review', confidence: 0.8, rationale: 'flag read from the abstract' }] }))
      return { pkg: { contract, tagger: { id: 'smt-abstract-review-flag', version }, items }, report: { answered: Object.keys(answers).length, packaged: items.length, skipped: {} } }
    } },
  }
  const root = makeTempRepo()
  try {
    mkdirSync(join(root, 'prompts'), { recursive: true })
    mkdirSync(join(root, 'imports'), { recursive: true })
    writeFileSync(join(root, 'prompts', `abstract-${kind}.txt`), 'Answer true when the abstract describes a review.\n')
    const work = (n: number) => ({ work_id: `doi:10.1/r${n}`, aliases: [], card: { id: `openalex:W${n}`, doi: `10.1/r${n}`, title: `Paper ${n}`, year: 2020, publication_type: 'article', abstract: null }, snapshot_at: '2026-01-01T00:00:00Z' })
    writeFileSync(join(root, 'data', 'works', '00.jsonl'), [1, 2].map((n) => JSON.stringify(work(n))).join('\n') + '\n')
    const text = 'We systematically searched four databases and pooled the results of every randomised trial that met the inclusion criteria.'
    const fakeFetch = (async (url: string) => {
      const ids = String(url).split('openalex:')[1]!.split('|')
      return new Response(JSON.stringify({ results: ids.map((id) => ({ id: `https://openalex.org/${id}`, abstract_inverted_index: Object.fromEntries(text.split(' ').map((w, i) => [`${w}${i}`, [i]])) })) }))
    }) as typeof fetch
    const { dir, run } = await prepare(root, kind, { model: 'claude-haiku-5-5', batch: 5, limit: null, works: null, all: false, out: join(root, 'local', 'abstract-runs', 'flag1') }, fakeFetch)
    assert.deepEqual([run.kind, run.model_id, run.works, run.batches], [kind, 'smt-abstract-review-flag', 2, 1])
    // 这一行说不要词表清单：运行目录里没有，READ-ME 里也不让参照去读它
    assert.ok(!existsSync(join(dir, 'vocab.txt')) && !readFileSync(join(dir, 'READ-ME.md'), 'utf8').includes('vocab.txt'))
    writeFileSync(join(dir, 'batch-0-out.json'), JSON.stringify({ 'doi:10.1/r1': true, 'doi:10.1/r2': false }))
    writeFileSync(join(dir, 'batch-audit-out.json'), JSON.stringify({ 'doi:10.1/r1': true, 'doi:10.1/r2': true }))
    assert.deepEqual(audit(dir, root).score, { same: 1, of: 2 })
    const receipt = build(root, dir)
    assert.deepEqual([receipt.model, receipt.written, receipt.report.packaged, receipt.read], ['smt-abstract-review-flag', `imports/smt-abstract-review-flag-${run.version}-001.json`, 1, ['doi:10.1/r1', 'doi:10.1/r2']])
    assert.deepEqual(JSON.parse(readFileSync(join(root, receipt.written!), 'utf8')).items.map((i: { work_id: string }) => i.work_id), ['doi:10.1/r1'])
    // 读过的下一轮不再选：按这一行的模型 id 去认
    const again = await prepare(root, kind, { model: 'claude-haiku-5-5', batch: 5, limit: null, works: null, all: false, out: join(root, 'local', 'abstract-runs', 'flag2') }, fakeFetch)
    assert.equal(again.run.works, 0)
    // 运行记录里写着表里没有的任务名（手改过、别的版本写的、或是对象原型上的名字）：抽查与出包都直接说出这个名字，不当成别的任务处理，也不写任何东西
    for (const [n, bad] of ['other', 'constructor', 7].entries()) {
      const odd = join(root, 'local', 'abstract-runs', `odd${n}`)
      mkdirSync(odd, { recursive: true })
      writeFileSync(join(odd, 'run.json'), JSON.stringify({ kind: bad, version: 'v', batches: 1, model_id: 'm' }))
      writeFileSync(join(odd, 'batch-audit-out.json'), '{}')
      const said = new RegExp(`run\\.json 里的任务名不认识：${bad}`)
      assert.throws(() => audit(odd, root), said)
      assert.throws(() => build(root, odd), said)
      assert.deepEqual(readdirSync(odd).sort(), ['batch-audit-out.json', 'run.json'])
    }
  } finally {
    delete tasks[kind]
    rmSync(root, { recursive: true, force: true })
  }
  assert.deepEqual(Object.keys(ABSTRACT_TASKS), ['design', 'roles', 'effects'])
})

// @spec SMT-ABSTRACT-007
test('出包的去处：目录不在先建好再删摘要；建不成就停下、摘要一份不少，修好再出一次照样写成', async () => {
  const root = makeTempRepo()
  try {
    cpSync(join(REPO_ROOT, 'prompts'), join(root, 'prompts'), { recursive: true })
    const card = { id: 'openalex:W1', doi: '10.1/x1', title: 'Trial 1', year: 2020, publication_type: 'article', abstract: null }
    writeFileSync(join(root, 'data', 'works', '00.jsonl'), `${JSON.stringify({ work_id: 'doi:10.1/x1', aliases: [], card, snapshot_at: '2026-01-01T00:00:00Z' })}\n`)
    const words = 'Participants were randomly assigned to two groups and followed for twelve weeks in this trial of a new treatment for symptoms.'.split(' ')
    const abstract_inverted_index = Object.fromEntries(words.map((w, i) => [`${w}${i}`, [i]]))
    const fakeFetch = (async () => new Response(JSON.stringify({ results: [{ id: 'https://openalex.org/W1', abstract_inverted_index }] }))) as unknown as typeof fetch
    const out = join(root, 'local', 'abstract-runs', 'run1')
    const { dir } = await prepare(root, 'design', { model: 'claude-haiku-5-5', batch: 5, limit: null, works: null, all: false, out }, fakeFetch)
    writeFileSync(join(dir, 'batch-0-out.json'), JSON.stringify({ 'doi:10.1/x1': 'rct' }))
    // 去处被一个同名文件占着：目录建不成
    const target = join(root, 'imports')
    rmSync(target, { recursive: true, force: true })
    writeFileSync(target, 'in the way')
    const before = readdirSync(dir).sort()
    assert.throws(() => build(root, dir), /目标目录建不成.*摘要留着/)
    assert.deepEqual([readdirSync(dir).sort(), before.includes('batch-0.json')], [before, true])
    // 已有的包坏了：同样在删摘要之前停下
    rmSync(target)
    mkdirSync(target)
    const { version } = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as { version: string }
    writeFileSync(join(target, `smt-abstract-design-${version}-001.json`), '{')
    assert.throws(() => build(root, dir), /不是合法的 JSON；摘要留着/)
    assert.ok(existsSync(join(dir, 'batch-0.json')))
    // 挪开之后目录还不存在：先建好再删摘要，包与回执都写成
    rmSync(target, { recursive: true })
    const receipt = build(root, dir)
    assert.ok(existsSync(join(root, receipt.written!)) && existsSync(join(dir, 'receipt.json')) && !existsSync(join(dir, 'batch-0.json')))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
