/**
 * 特征测试（只钉现状，不带规格标记；最后一条例外）：`pnpm evaluate` 在冻结夹具仓上打印的每一行，中文、英文各一份。
 * 三种仓：摆了账本的冻结夹具仓（有标准答案、社区裁决、模型参考标注）；同一份再多几行参考标注（走到「建议太少、不算比例」那一支）；
 * 空仓（没有模型建议、没有裁决）。快照在 `evaluate-output.snap.json`；有意改了就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件。
 */
import assert from 'node:assert/strict'
import { appendFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { EVIDENCE_STUDY_DESIGNS } from 'scholar-meta'
import { main as evaluateMain } from './evaluate.js'
import { FROZEN_WORKS, buildFrozenLedger, makeFrozenRepo, matchSnapshot } from './lib/test-fixtures.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'evaluate-output.snap.json')

/** 跑一次 evaluate，回它打印的每一行（一次 console.log 算一项，里面的换行照留） */
async function printed(root: string, lang: 'zh' | 'en'): Promise<string[]> {
  const lines: string[] = []
  const realLog = console.log
  console.log = (...a: unknown[]) => { lines.push(a.join(' ')) }
  try { assert.equal(await evaluateMain(['--root', root, '--lang', lang]), 0) } finally { console.log = realLog }
  return lines
}

test('evaluate 的输出：冻结夹具仓上中英文逐行钉住', async () => {
  const root = await buildFrozenLedger()
  try {
    for (const lang of ['zh', 'en'] as const) matchSnapshot(SNAP, `冻结夹具仓·${lang}`, await printed(root, lang))
    // 再来一位参考标注者，标了六篇，其中大多数模型没有建议：走到「建议太少、不算比例」那一支
    const { WB, WC, WE, WF, WG, WH } = FROZEN_WORKS
    appendFileSync(join(root, 'data', 'model-reference', 'reader.jsonl'), [WB, WC, WE, WF, WG, WH].map((w) => `${JSON.stringify({ work_id: w, tags: ['adhd'], by: 'model:second', at: '2026-03-02T00:00:00Z' })}\n`).join(''))
    for (const lang of ['zh', 'en'] as const) matchSnapshot(SNAP, `冻结夹具仓加一位参考标注者·${lang}`, await printed(root, lang))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('evaluate 的输出：空仓如实说没有，中英文逐行钉住', async () => {
  const root = makeFrozenRepo(EVIDENCE_STUDY_DESIGNS)
  try {
    for (const lang of ['zh', 'en'] as const) matchSnapshot(SNAP, `空仓·${lang}`, await printed(root, lang))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

// @spec SMT-QUALITY-007
test('evaluate 的标点：英文的「Study design」后面是半角冒号加空格，中文照旧用全角', async () => {
  const root = await buildFrozenLedger()
  try {
    const [en, zh] = [(await printed(root, 'en')).join('\n'), (await printed(root, 'zh')).join('\n')]
    assert.ok(/^ {2}Study design: \S/m.test(en) && !en.includes('Study design：') && /^ {2}研究设计：\S/m.test(zh))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
