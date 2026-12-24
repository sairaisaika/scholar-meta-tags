/**
 * 特征测试（只钉现状，不带规格标记）：页面文案（中英两份）整体的规范化哈希。读者看到的字一个都不该在重构里变；
 * 文案挪到别的文件、换了先后都不影响这里（按键排序后再算），改一个字、加一个键、少一个键都会红。
 * 快照里另存每个键的短哈希（中 / 英），红了能看出是哪一条。快照在 `site-text.snap.json`；
 * 有意改文案就带 `SMT_UPDATE_SNAPSHOTS=1` 重跑本文件——那是对读者的文字改动，提交里要说明。
 */
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { TEXT, fmt } from '../site/src/i18n.js'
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
