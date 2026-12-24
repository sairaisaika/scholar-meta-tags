/**
 * 贡献包入库的规则库（`scripts/lib/import-core.ts`）：不经过目录，直接给它名字与内容，得到与命令相同的记录；
 * 规则库自己不读写文件、不出网、不看时钟；记在备注里的格式只在它那里拼、只在它那里读。
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_STUDY_DESIGNS } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { FROZEN_T0 as T0, makeFrozenRepo } from './lib/test-fixtures.js'
import { loadAssertions, loadConfig, loadWorks } from './lib/store.js'
import { workCanon } from './lib/export-core.js'
import { IMPORT_FORM, answerFingerprint, answerOfNote, checkSources, confidenceOfNote, importNote, importRulesOf, planAssertions, replayLedger } from './lib/import-core.js'
import type { PackageSource } from './lib/import-core.js'
import { runImport } from './import.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const t = (tag: string, confidence: number | null = 0.9) => ({ tag, confidence })
const PACKAGES: Record<string, unknown> = {
  'a-model.json': { tagger: { id: 'a-model', version: 'v1' }, items: [
    { work_id: 'doi:10.1000/one', tags: [t('ADHD'), t('Sleep quality', 0.75), t('No Confidence', null), t('Too low', 0.2)] },
    { work_id: 'pmid:31900000', tags: [t('B'), t('A')] },
    { work_id: 'isbn:1', tags: [t('A')] },
  ] },
  'b-model.json': { tagger: { id: 'b-model', version: 'v2' }, items: [{ work_id: 'doi:10.1000/one', tags: [t('ADHD', 1)] }] },
}
/** 不从目录里读：名字与内容都在内存里 */
const fromMemory = (packages: Record<string, unknown>): PackageSource[] =>
  Object.entries(packages).map(([name, value]) => ({ file: `elsewhere/${name}`, rel: name, read: () => JSON.stringify(value) }))
/** 只用规则库走一遍：重放账本 → 逐包检查 → 生成要写的记录 */
function planOf(root: string, sources: readonly PackageSource[], at: number): { fresh: EvidenceAnnotation[]; refused: number } {
  const state = replayLedger(loadAssertions(root).assertions, workCanon(loadWorks(root)))
  const { reports, good } = checkSources(state, sources, importRulesOf(loadConfig(root)))
  return { fresh: planAssertions(state, good, new Date(at)).fresh, refused: reports.filter((r) => r.refused).length }
}

// @spec SMT-HYGIENE-015
test('入库规则：包不从目录来，直接给名字与内容，写出的记录与命令从目录读进来时逐字相同', async () => {
  const viaCommand = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  mkdirSync(join(viaCommand, 'imports'), { recursive: true })
  for (const [name, value] of Object.entries(PACKAGES)) writeFileSync(join(viaCommand, 'imports', name), `${JSON.stringify(value)}\n`)
  const r = await runImport({ root: viaCommand, now: () => new Date(T0), log: () => {} })
  assert.ok(r.added > 0)
  const written = loadAssertions(viaCommand).assertions.filter((a) => a.source?.form === IMPORT_FORM)
  const viaRules = planOf(makeFrozenRepo(EVIDENCE_STUDY_DESIGNS), fromMemory(PACKAGES), T0)
  assert.equal(viaRules.refused, 0)
  const byId = (x: EvidenceAnnotation, y: EvidenceAnnotation) => (x.id < y.id ? -1 : 1)
  assert.deepEqual([...viaRules.fresh].sort(byId), [...written].sort(byId))
  // 时刻严格递增，跨包连着数
  assert.deepEqual(viaRules.fresh.map((a) => Date.parse(a.at)), viaRules.fresh.map((_, i) => T0 + i))
  // 账本里已经有了：同一批再来一遍，一行不写
  assert.deepEqual(planOf(viaCommand, fromMemory(PACKAGES), T0 + 1000).fresh, [])
  // 整包不成形的照样拒绝，而且来源叫什么名字就报什么名字
  const state = replayLedger([], (k) => k)
  const unread = (): string => { throw new Error('名字不合规矩的不该去读内容') }
  const bad = checkSources(state, [{ file: 'elsewhere/x.json', rel: 'x.json', read: () => '{oops' }, { file: 'elsewhere/sub/y.json', rel: 'sub/y.json', read: unread }], importRulesOf(loadConfig(viaCommand)))
  assert.deepEqual(bad.reports.map((p) => [p.file, p.refused]), [['elsewhere/x.json', 'not_json'], ['elsewhere/sub/y.json', 'bad_file_name']])
  assert.deepEqual(bad.good, [])
})

// @spec SMT-HYGIENE-015
test('入库规则：规则库自己不读写文件、不出网、不看时钟；命令文件不再自己拼记录，导出不再自己读备注', () => {
  const lib = readFileSync(join(HERE, 'lib', 'import-core.ts'), 'utf8')
  const code = lib.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.deepEqual(code.match(/from\s+'node:[^']+'/g) ?? [], [])
  assert.doesNotMatch(code, /\b(?:readFileSync|writeFileSync|appendFileSync|existsSync|fetch|process\.|Date\.now|console\.)\b|new Date\(\s*\)/)
  for (const m of code.matchAll(/from\s+'(\.[^']+)'/g)) assert.ok(['./store.js', './tagger.js'].includes(m[1]!), `规则库多引了 ${m[1]}`)
  const command = readFileSync(join(HERE, 'import.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.doesNotMatch(command, /annotationId|validateTagContribution|answer=|confidence=/)
  // 导出那边读备注，用的是规则库里的读法，不自己再写一遍
  const exportCore = readFileSync(join(HERE, 'lib', 'export-core.ts'), 'utf8')
  assert.doesNotMatch(exportCore, /answer=|confidence=|'import\/1'/)
  assert.match(exportCore, /import \{[^}]*answerOfNote[^}]*confidenceOfNote[^}]*\} from '\.\/import-core\.js'/)
})

// @spec SMT-HYGIENE-015
test('入库规则：备注的拼与读是一对——拼出来的读得回去，回答指纹只看标签键与置信度、不看先后', () => {
  const answer = answerFingerprint([{ tag_key: 'b', confidence: 0.9 }, { tag_key: 'a', confidence: null }])
  assert.match(answer, /^[0-9a-f]{12}$/)
  assert.equal(answerFingerprint([{ tag_key: 'a', confidence: null }, { tag_key: 'b', confidence: 0.9 }]), answer)
  assert.notEqual(answerFingerprint([{ tag_key: 'a', confidence: 0.5 }, { tag_key: 'b', confidence: 0.9 }]), answer)
  assert.equal(importNote('p.json', 0.75, answer), `import:p.json;confidence=0.75;answer=${answer}`)
  assert.equal(importNote('p.json', null, answer), `import:p.json;answer=${answer}`)
  for (const c of [0, 0.75, 1, null]) {
    const note = importNote('p.json', c, answer)
    assert.deepEqual([confidenceOfNote(note), answerOfNote(note)], [c, answer])
  }
  assert.deepEqual([confidenceOfNote(null), answerOfNote(undefined), answerOfNote('answer=xyz')], [null, null, null])
})
