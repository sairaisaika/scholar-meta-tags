/**
 * 特征测试（只钉现状，不带规格标记；最后一条例外）：页面文案（中英两份）整体的规范化哈希。读者看到的字一个都不该在重构里变；
 * 文案挪到别的文件、换了先后都不影响这里（按键排序后再算），改一个字、加一个键、少一个键都会红。
 * 快照里另存每个键的短哈希（中 / 英），红了能看出是哪一条。快照在 `site-text.snap.json`；
 * 有意改文案就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件——那是对读者的文字改动，提交里要说明。
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { TEXT, fmt, quorumWords } from '../site/src/i18n.js'
import { canonical, sha256 } from './lib/store.js'
import { matchSnapshot } from './lib/test-fixtures.js'

const SNAP = join(dirname(fileURLToPath(import.meta.url)), 'site-text.snap.json')

test('页面文案：中英两份的键相同、都是字符串；整体哈希与每个键的短哈希与快照相同', () => {
  const zh = TEXT.zh as Record<string, unknown>
  const en = TEXT.en as Record<string, unknown>
  assert.deepEqual(Object.keys(TEXT).sort(), ['en', 'zh'])
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const [k, v] of [...Object.entries(zh), ...Object.entries(en)]) assert.equal(typeof v, 'string', k)
  const short = (v: unknown) => sha256(String(v)).slice(0, 8)
  matchSnapshot(SNAP, '整体', { keys: Object.keys(zh).length, sha256: sha256(canonical(TEXT)), zh: sha256(canonical(zh)), en: sha256(canonical(en)) })
  matchSnapshot(SNAP, '逐键（中 / 英）', Object.fromEntries(Object.keys(zh).sort().map((k) => [k, `${short(zh[k])} ${short(en[k])}`])))
})

test('占位符：填得上的填，填不上的原样留着', () => {
  assert.equal(fmt('{a} 与 {b}，{a}', { a: 1, b: 'x' }), '1 与 x，1')
  assert.equal(fmt('{missing} {a}', { a: 0 }), '{missing} 0')
  assert.equal(fmt('没有占位符'), '没有占位符')
})

// @spec SMT-SITE-033
test('规则页的单侧说明照现行参数填：默认参数与原文一字不差；换了置信度或门槛，说明跟着变', () => {
  const said = (locale: 'zh' | 'en', confidence: number, threshold: number) => {
    const w = quorumWords({ confidence, threshold }, locale)
    return fmt(TEXT[locale].aboutOneSided, { conf: w.conf, one: w.one, thr: w.half })
  }
  assert.equal(said('zh', 0.8, 0.5), '「两侧 80% 区间的下界 > 门槛」等价于单侧 90%：我们只问「支持比例有 90% 把握高于一半吗」，不问上界。')
  assert.equal(said('en', 0.8, 0.5), '“Lower bound of the two-sided 80% interval above the threshold” is the same as one-sided 90%: we only ask “are we 90% sure the share of support is above one half”, never about the upper bound.')
  assert.equal(said('zh', 0.95, 0.6), '「两侧 95% 区间的下界 > 门槛」等价于单侧 97.5%：我们只问「支持比例有 97.5% 把握高于 60% 吗」，不问上界。')
  assert.ok(said('en', 0.9, 2 / 3).includes('we 95% sure the share of support is above 66.6667%'))
  assert.ok(said('en', 0.9994, 0.9996).includes('we 99.97% sure the share of support is above 99.96%'))
  assert.deepEqual(quorumWords({ confidence: 0.95, threshold: 0.6 }, 'zh'), { conf: '95%', one: '97.5%', thr: '60%', half: ' 60% ' })
  // 页面上写死的百分数一个都不留
  for (const locale of ['zh', 'en'] as const) assert.ok(!/\d+%/.test(TEXT[locale].aboutOneSided + TEXT[locale].aboutKnobsHint))
})
